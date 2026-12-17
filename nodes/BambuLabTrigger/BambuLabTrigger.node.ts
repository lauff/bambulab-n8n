import type {
	IDataObject,
	ILoadOptionsFunctions,
	INodePropertyOptions,
	INodeType,
	INodeTypeDescription,
	ITriggerFunctions,
	ITriggerResponse,
} from 'n8n-workflow';
import { NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';
import {
	bambuApiRequest,
	mergeReport,
	openMqtt,
	PUSHALL,
	resolveTarget,
	type ConnectionType,
} from '../BambuLab/transport';
import { simplifyStatus } from '../BambuLab/status';
import { testLanConnection } from '../BambuLab/credentialTest';

type BambuEvent =
	| 'printStarted'
	| 'printFinished'
	| 'printFailed'
	| 'printPaused'
	| 'printResumed'
	| 'stateChanged'
	| 'progress'
	| 'error';

/** Compares the previous and current state and returns the events that happened. */
export function detectEvents(
	prev: IDataObject | undefined,
	cur: IDataObject,
	progressStep: number,
): Array<{ event: BambuEvent; details?: IDataObject }> {
	const events: Array<{ event: BambuEvent; details?: IDataObject }> = [];
	if (!prev) return events; // first full report only establishes the baseline

	const before = prev.gcode_state as string | undefined;
	const after = cur.gcode_state as string | undefined;
	if (after && before !== after) {
		events.push({ event: 'stateChanged', details: { from: before, to: after } });
		if (after === 'RUNNING' && before === 'PAUSE') events.push({ event: 'printResumed' });
		else if (after === 'RUNNING' || (after === 'PREPARE' && before !== 'RUNNING'))
			events.push({ event: 'printStarted' });
		if (after === 'FINISH') events.push({ event: 'printFinished' });
		if (after === 'FAILED') events.push({ event: 'printFailed' });
		if (after === 'PAUSE') events.push({ event: 'printPaused' });
	}

	const p0 = Number(prev.mc_percent ?? 0);
	const p1 = Number(cur.mc_percent ?? 0);
	if (
		progressStep > 0 &&
		after === 'RUNNING' &&
		Math.floor(p1 / progressStep) > Math.floor(p0 / progressStep)
	) {
		events.push({ event: 'progress', details: { percent: p1 } });
	}

	const errBefore = Number(prev.print_error ?? 0);
	const errAfter = Number(cur.print_error ?? 0);
	const hmsBefore = new Set(((prev.hms as IDataObject[]) ?? []).map((h) => `${h.attr}-${h.code}`));
	const newHms = ((cur.hms as IDataObject[]) ?? []).filter(
		(h) => !hmsBefore.has(`${h.attr}-${h.code}`),
	);
	if ((errAfter && errAfter !== errBefore) || newHms.length) {
		events.push({
			event: 'error',
			details: {
				printError: errAfter || undefined,
				printErrorHex: errAfter ? errAfter.toString(16).toUpperCase().padStart(8, '0') : undefined,
				newHms,
			},
		});
	}
	return events;
}

export class BambuLabTrigger implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Bambu Lab Cloud Trigger',
		name: 'bambuLabTrigger',
		icon: { light: 'file:../BambuLab/bambulab.svg', dark: 'file:../BambuLab/bambulab.dark.svg' },
		group: ['trigger'],
		version: [1],
		subtitle: '={{$parameter["events"].join(", ")}}',
		description:
			'Starts the workflow on Bambu Lab printer events (print finished, failed, paused, errors …)',
		defaults: { name: 'Bambu Lab Cloud Trigger' },
		inputs: [],
		outputs: [NodeConnectionTypes.Main],
		credentials: [
			{
				name: 'bambuLabCloudApi',
				required: true,
				displayOptions: { show: { connection: ['cloud'] } },
			},
			{
				name: 'bambuLabLanApi',
				required: true,
				testedBy: 'testLanConnection',
				displayOptions: { show: { connection: ['lan'] } },
			},
		],
		properties: [
			{
				displayName: 'Connection',
				name: 'connection',
				type: 'options',
				required: true,
				noDataExpression: true,
				options: [
					{ name: 'Bambu Cloud', value: 'cloud' },
					{ name: 'LAN', value: 'lan' },
				],
				default: 'cloud',
			},
			{
				displayName: 'Printer Name or ID',
				name: 'printer',
				type: 'options',
				typeOptions: { loadOptionsMethod: 'getPrinters' },
				required: true,
				default: '',
				description:
					'Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>',
				displayOptions: { show: { connection: ['cloud'] } },
			},
			{
				displayName: 'Events',
				name: 'events',
				type: 'multiOptions',
				required: true,
				default: ['printFinished', 'printFailed', 'error'],
				options: [
					{ name: 'Any State Change', value: 'stateChanged' },
					{ name: 'Error / HMS Message', value: 'error' },
					{ name: 'Print Failed', value: 'printFailed' },
					{ name: 'Print Finished', value: 'printFinished' },
					{ name: 'Print Paused', value: 'printPaused' },
					{
						name: 'Print Progress',
						value: 'progress',
						description: 'Fires every N percent, see option below',
					},
					{ name: 'Print Resumed', value: 'printResumed' },
					{ name: 'Print Started', value: 'printStarted' },
				],
			},
			{
				displayName: 'Progress Step (%)',
				name: 'progressStep',
				type: 'number',
				required: true,
				typeOptions: { minValue: 1, maxValue: 100 },
				default: 25,
				description: 'Fire the progress event every time the print passes a multiple of this value',
				displayOptions: { show: { events: ['progress'] } },
			},
		],
	};

	methods = {
		credentialTest: { testLanConnection },
		loadOptions: {
			async getPrinters(this: ILoadOptionsFunctions): Promise<INodePropertyOptions[]> {
				const res = await bambuApiRequest.call(this, 'GET', '/v1/iot-service/api/user/bind');
				return ((res.devices as IDataObject[]) ?? []).map((d) => ({
					name: `${d.name} (${d.dev_product_name ?? d.dev_model_name ?? 'printer'})`,
					value: d.dev_id as string,
				}));
			},
		},
	};

	async trigger(this: ITriggerFunctions): Promise<ITriggerResponse> {
		const connection = this.getNodeParameter('connection', 'cloud') as ConnectionType;
		const wanted = new Set(this.getNodeParameter('events') as string[]);
		const progressStep = wanted.has('progress')
			? (this.getNodeParameter('progressStep') as number)
			: 0;
		const target = await resolveTarget.call(
			this,
			connection,
			connection !== 'lan' ? (this.getNodeParameter('printer') as string) : undefined,
		);
		const serial = target.serial;
		const { client, close } = await openMqtt(target, true);

		const state: IDataObject = {};
		let baseline: IDataObject | undefined;
		let manualResolve: ((s: IDataObject) => void) | undefined;

		client.on('connect', () => {
			client.subscribe(`device/${serial}/report`, (err) => {
				if (err) {
					this.emitError(
						new NodeOperationError(this.getNode(), `Subscribe failed: ${err.message}`),
					);
					return;
				}
				// one full dump per (re)connect; P-series printers only push deltas afterwards
				client.publish(`device/${serial}/request`, JSON.stringify(PUSHALL));
			});
		});

		client.on('error', (err) => {
			if (/not authori[sz]ed|bad user name or password/i.test(err.message)) {
				this.emitError(
					new NodeOperationError(
						this.getNode(),
						connection === 'cloud'
							? `Bambu Cloud rejected the login (token expired?): ${err.message}`
							: `Printer rejected the login (wrong access code?): ${err.message}`,
					),
				);
			}
		});

		client.on('message', (_topic, buf) => {
			let msg: IDataObject;
			try {
				msg = JSON.parse(buf.toString());
			} catch {
				return;
			}
			const print = msg.print as IDataObject | undefined;
			if (!print || print.command !== 'push_status') return;

			const prev = baseline ? (JSON.parse(JSON.stringify(state)) as IDataObject) : undefined;
			mergeReport(state, print);
			if (state.gcode_state === undefined) return; // wait for a full report

			if (manualResolve) {
				manualResolve(state);
				manualResolve = undefined;
			}

			const events = detectEvents(prev, state, progressStep).filter((e) => wanted.has(e.event));
			baseline = state;
			for (const e of events) {
				this.emit([
					this.helpers.returnJsonArray([
						{
							event: e.event,
							...e.details,
							printer: simplifyStatus(serial, state),
							timestamp: new Date().toISOString(),
						},
					]),
				]);
			}
		});

		// "Test step" in the editor: emit the current status once so the user sees the data shape
		const manualTriggerFunction = async () => {
			const current = await new Promise<IDataObject>((resolve) => {
				if (state.gcode_state !== undefined) resolve(state);
				else manualResolve = resolve;
			});
			this.emit([
				this.helpers.returnJsonArray([
					{
						event: 'test',
						printer: simplifyStatus(serial, current),
						timestamp: new Date().toISOString(),
					},
				]),
			]);
		};

		const closeFunction = async () => {
			await close();
		};

		return { closeFunction, manualTriggerFunction };
	}
}
