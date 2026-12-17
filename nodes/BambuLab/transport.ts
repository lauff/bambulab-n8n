import type {
	IDataObject,
	IExecuteFunctions,
	IHttpRequestMethods,
	ILoadOptionsFunctions,
	ITriggerFunctions,
} from 'n8n-workflow';
import { connect, type MqttClient } from 'mqtt';

type Ctx = IExecuteFunctions | ILoadOptionsFunctions | ITriggerFunctions;

export interface CloudCredentials {
	region: 'global' | 'china';
	accessToken: string;
	userId?: string;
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

export interface MqttSession {
	client: MqttClient;
	publish: (serial: string, payload: IDataObject) => void;
	close: () => Promise<void>;
}

/** Opens a cloud MQTT connection and resolves once connected. */
export async function connectCloudMqtt(this: Ctx, creds: CloudCredentials): Promise<MqttSession> {
	const uid = await getUserId.call(this, creds);
	const client = connect(mqttBrokerUrl(creds.region), {
		username: `u_${uid}`,
		password: creds.accessToken,
		clientId: `n8n-bambu-${Math.random().toString(16).slice(2, 10)}`,
		connectTimeout: 15_000,
		reconnectPeriod: 0,
	});
	await new Promise<void>((resolve, reject) => {
		client.once('connect', () => resolve());
		client.once('error', (e) => reject(e));
	});
	return {
		client,
		publish: (serial, payload) => client.publish(`device/${serial}/request`, JSON.stringify(payload)),
		close: async () => {
			await client.endAsync(true);
		},
	};
}

/** Deep-merges incremental printer reports into one state object. */
export function mergeReport(target: IDataObject, patch: IDataObject): IDataObject {
	for (const [k, v] of Object.entries(patch)) {
		if (v && typeof v === 'object' && !Array.isArray(v) && target[k] && typeof target[k] === 'object') {
			mergeReport(target[k] as IDataObject, v as IDataObject);
		} else {
			target[k] = v;
		}
	}
	return target;
}

/** Requests a full status dump (`pushall`) and returns the `print` object. */
export async function fetchPrinterStatus(
	this: Ctx,
	serial: string,
	timeoutMs = 15_000,
): Promise<IDataObject> {
	const creds = (await this.getCredentials('bambuLabCloudApi')) as unknown as CloudCredentials;
	const session = await connectCloudMqtt.call(this, creds);
	try {
		return await new Promise<IDataObject>((resolve, reject) => {
			const timer = setTimeout(
				() => reject(new Error(`No status from printer ${serial} within ${timeoutMs / 1000}s (offline?)`)),
				timeoutMs,
			);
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
					clearTimeout(timer);
					resolve(print);
				}
			});
			session.client.subscribe(`device/${serial}/report`, (err) => {
				if (err) {
					clearTimeout(timer);
					return reject(err);
				}
				session.publish(serial, {
					pushing: { sequence_id: '0', command: 'pushall', version: 1, push_target: 1 },
				});
			});
		});
	} finally {
		await session.close();
	}
}
