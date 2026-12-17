import type {
	IDataObject,
	IExecuteFunctions,
	IHttpRequestMethods,
	ILoadOptionsFunctions,
	ITriggerFunctions,
} from 'n8n-workflow';
import { sleep } from 'n8n-workflow';
import { connect, type MqttClient } from 'mqtt';

type Ctx = IExecuteFunctions | ILoadOptionsFunctions | ITriggerFunctions;

export type ConnectionType = 'cloud' | 'lan';

export interface CloudCredentials {
	region: 'global' | 'china';
	accessToken: string;
	userId?: string;
}

export interface LanCredentials {
	host: string;
	serial: string;
	accessCode: string;
}

/** Everything needed to open an MQTT session to one printer. */
export interface MqttTarget {
	url: string;
	username: string;
	password: string;
	serial: string;
	/** LAN printers use a self-signed certificate. */
	insecure: boolean;
}

export const apiBaseUrl = (region: string) =>
	region === 'china' ? 'https://api.bambulab.cn' : 'https://api.bambulab.com';

export const mqttBrokerUrl = (region: string) =>
	region === 'china' ? 'mqtts://cn.mqtt.bambulab.com:8883' : 'mqtts://us.mqtt.bambulab.com:8883';

export async function bambuApiRequest(
	this: Ctx,
	method: IHttpRequestMethods,
	path: string,
	qs: IDataObject = {},
	body?: IDataObject,
): Promise<IDataObject> {
	const creds = (await this.getCredentials('bambuLabCloudApi')) as unknown as CloudCredentials;
	return (await this.helpers.httpRequestWithAuthentication.call(this, 'bambuLabCloudApi', {
		method,
		url: apiBaseUrl(creds.region) + path,
		qs,
		body,
		json: true,
	})) as IDataObject;
}

function uidFromJwt(token: string): string | undefined {
	try {
		const payload = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString());
		const uid = payload.uid ?? payload.user_id ?? payload.sub;
		return uid ? String(uid) : undefined;
	} catch {
		return undefined;
	}
}

/** Resolves the numeric user id needed as MQTT username (`u_<uid>`). */
export async function getUserId(this: Ctx, creds: CloudCredentials): Promise<string> {
	if (creds.userId) return String(creds.userId).replace(/^u_/, '');
	try {
		const pref = await bambuApiRequest.call(this, 'GET', '/v1/design-user-service/my/preference');
		if (pref.uid) return String(pref.uid);
	} catch {
		// fall through to the next strategy
	}
	const fromJwt = uidFromJwt(creds.accessToken);
	if (fromJwt) return fromJwt;
	throw new Error('Could not determine Bambu user ID. Please enter it in the credentials.');
}

export function lanTarget(creds: LanCredentials): MqttTarget {
	return {
		url: `mqtts://${creds.host.trim()}:8883`,
		username: 'bblp',
		password: creds.accessCode.trim(),
		serial: creds.serial.trim(),
		insecure: true,
	};
}

/**
 * Builds the MQTT target for the selected connection type.
 * Cloud: printer serial comes from the node parameter. LAN: from the credential.
 */
export async function resolveTarget(
	this: Ctx,
	connection: ConnectionType,
	cloudSerial?: string,
): Promise<MqttTarget> {
	if (connection === 'lan') {
		const creds = (await this.getCredentials('bambuLabLanApi')) as unknown as LanCredentials;
		return lanTarget(creds);
	}
	const creds = (await this.getCredentials('bambuLabCloudApi')) as unknown as CloudCredentials;
	if (!cloudSerial) throw new Error('No printer selected');
	return {
		url: mqttBrokerUrl(creds.region),
		username: `u_${await getUserId.call(this, creds)}`,
		password: creds.accessToken,
		serial: cloudSerial,
		insecure: false,
	};
}

export interface MqttSession {
	client: MqttClient;
	publish: (payload: IDataObject) => void;
	close: () => Promise<void>;
}

export async function openMqtt(target: MqttTarget, reconnect = false): Promise<MqttSession> {
	const client = connect(target.url, {
		username: target.username,
		password: target.password,
		rejectUnauthorized: !target.insecure,
		clientId: `n8n-bambu-${Math.random().toString(16).slice(2, 10)}`,
		connectTimeout: 15_000,
		reconnectPeriod: reconnect ? 10_000 : 0,
	});
	if (!reconnect) {
		await new Promise<void>((resolve, reject) => {
			client.once('connect', () => resolve());
			client.once('error', (e) => reject(e));
		});
	}
	return {
		client,
		publish: (payload) =>
			client.publish(`device/${target.serial}/request`, JSON.stringify(payload)),
		close: async () => {
			await client.endAsync(true);
		},
	};
}

export const PUSHALL = {
	pushing: { sequence_id: '0', command: 'pushall', version: 1, push_target: 1 },
};

/** Deep-merges incremental printer reports into one state object. */
export function mergeReport(target: IDataObject, patch: IDataObject): IDataObject {
	for (const [k, v] of Object.entries(patch)) {
		if (
			v &&
			typeof v === 'object' &&
			!Array.isArray(v) &&
			target[k] &&
			typeof target[k] === 'object'
		) {
			mergeReport(target[k] as IDataObject, v as IDataObject);
		} else {
			target[k] = v;
		}
	}
	return target;
}

/** Requests a full status dump (`pushall`) and returns the `print` object. */
export async function fetchPrinterStatus(
	target: MqttTarget,
	timeoutMs = 15_000,
): Promise<IDataObject> {
	const session = await openMqtt(target);
	try {
		return await new Promise<IDataObject>((resolve, reject) => {
			// `sleep` is not cancellable; `state.done` makes a late timeout a no-op
			const state = { done: false };
			void sleep(timeoutMs).then(() => {
				if (!state.done)
					reject(
						new Error(
							`No status from printer ${target.serial} within ${timeoutMs / 1000}s (offline?)`,
						),
					);
			});
			session.client.on('message', (_topic, buf) => {
				let msg: IDataObject;
				try {
					msg = JSON.parse(buf.toString());
				} catch {
					return;
				}
				const print = msg.print as IDataObject | undefined;
				// a full report carries gcode_state; small incremental pushes do not
				if (print && print.gcode_state !== undefined) {
					state.done = true;
					resolve(print);
				}
			});
			session.client.subscribe(`device/${target.serial}/report`, (err) => {
				if (err) {
					state.done = true;
					return reject(err);
				}
				session.publish(PUSHALL);
			});
		});
	} finally {
		await session.close();
	}
}

export interface CommandResult extends IDataObject {
	sent: boolean;
	acknowledged: boolean;
	result?: string;
	reason?: string;
	reply?: IDataObject;
}

/**
 * Publishes a command (e.g. `{ print: { command: 'pause' } }`) and waits for the printer's
 * reply with the same sequence_id. Resolves with `acknowledged: false` if no reply arrives.
 */
export async function sendPrinterCommand(
	target: MqttTarget,
	payload: IDataObject,
	timeoutMs = 10_000,
): Promise<CommandResult> {
	const session = await openMqtt(target);
	const sequenceId = String(Math.floor(Math.random() * 1_000_000));
	const [group] = Object.keys(payload);
	const body: IDataObject = { ...(payload[group] as IDataObject), sequence_id: sequenceId };
	try {
		return await new Promise<CommandResult>((resolve, reject) => {
			const state = { done: false };
			void sleep(timeoutMs).then(() => {
				if (!state.done) resolve({ sent: true, acknowledged: false, command: body.command });
			});
			session.client.on('message', (_topic, buf) => {
				let msg: IDataObject;
				try {
					msg = JSON.parse(buf.toString());
				} catch {
					return;
				}
				const reply = msg[group] as IDataObject | undefined;
				if (reply && String(reply.sequence_id) === sequenceId && reply.command === body.command) {
					state.done = true;
					resolve({
						sent: true,
						acknowledged: true,
						command: body.command,
						result: reply.result as string | undefined,
						reason: (reply.reason as string) || undefined,
						reply,
					});
				}
			});
			session.client.subscribe(`device/${target.serial}/report`, (err) => {
				if (err) {
					state.done = true;
					return reject(err);
				}
				session.publish({ [group]: body });
			});
		});
	} finally {
		await session.close();
	}
}
