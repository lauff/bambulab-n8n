import type {
	IDataObject,
	IExecuteFunctions,
	ILoadOptionsFunctions,
	INodeExecutionData,
	INodePropertyOptions,
	INodeType,
	INodeTypeDescription,
	JsonObject,
} from 'n8n-workflow';
import { NodeApiError, NodeConnectionTypes, NodeOperationError } from 'n8n-workflow';

import { bambuApiRequest, fetchPrinterStatus, sendPrinterCommand } from './transport';
import { simplifyStatus } from './status';

const COMMANDS = ['pause', 'resume', 'stop', 'setLight', 'setSpeed', 'gcode'];

function buildCommand(this: IExecuteFunctions, operation: string, i: number): IDataObject {
	switch (operation) {
		case 'pause':
		case 'resume':
		case 'stop':
			return { print: { command: operation, param: '' } };
		case 'setSpeed':
			return { print: { command: 'print_speed', param: this.getNodeParameter('speedLevel', i) } };
		case 'gcode': {
			const gcode = (this.getNodeParameter('gcode', i) as string).trim();
			return { print: { command: 'gcode_line', param: `${gcode}\n` } };
		}
		case 'setLight':
			return {
				system: {
					command: 'ledctrl',
					led_node: 'chamber_light',
					led_mode: this.getNodeParameter('lightMode', i),
					led_on_time: 500,
					led_off_time: 500,
					loop_times: 0,
					interval_time: 0,
				},
			};
		default:
			throw new NodeOperationError(this.getNode(), `Unknown command: ${operation}`, {
				itemIndex: i,
			});
	}
}

export class BambuLab implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Bambu Lab Cloud',
		name: 'bambuLab',
		icon: { light: 'file:bambulab.svg', dark: 'file:bambulab.dark.svg' },
		group: ['input'],
		version: [1],
		subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
		description: 'Read status of and control Bambu Lab 3D printers via the Bambu Cloud',
		defaults: { name: 'Bambu Lab Cloud' },
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		usableAsTool: true,
		credentials: [{ name: 'bambuLabCloudApi', required: true }],
		properties: [
			{
				displayName: 'Resource',
				name: 'resource',
				type: 'options',
				noDataExpression: true,
				options: [
					{ name: 'Printer', value: 'printer' },
					{ name: 'Print Task', value: 'task' },
				],
				default: 'printer',
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['printer'] } },
				options: [
					{
						name: 'Get Many',
						value: 'getAll',
						description: 'List many printers bound to the account',
						action: 'Get many printers',
					},
					{
						name: 'Get Status',
						value: 'getStatus',
						description: 'Read live status (temperatures, progress, AMS, errors)',
						action: 'Get printer status',
					},
					{
						name: 'Pause Print',
						value: 'pause',
						description: 'Pause the running print',
						action: 'Pause the print',
					},
					{
						name: 'Resume Print',
						value: 'resume',
						description: 'Resume a paused print',
						action: 'Resume the print',
					},
					{
						name: 'Send G-Code',
						value: 'gcode',
						description: 'Send raw G-code lines to the printer',
						action: 'Send g code',
					},
					{
						name: 'Set Light',
						value: 'setLight',
						description: 'Switch the chamber light on or off',
						action: 'Set the light',
					},
					{
						name: 'Set Print Speed',
						value: 'setSpeed',
						description: 'Change the speed profile of the running print',
						action: 'Set print speed',
					},
					{
						name: 'Stop Print',
						value: 'stop',
						description: 'Cancel the running print (cannot be undone)',
						action: 'Stop the print',
					},
				],
				default: 'getStatus',
			},
			{
				displayName: 'Operation',
				name: 'operation',
				type: 'options',
				noDataExpression: true,
				displayOptions: { show: { resource: ['task'] } },
				options: [
					{
						name: 'Get Many',
						value: 'getAll',
						description: 'List recent print tasks',
						action: 'Get many print tasks',
					},
				],
				default: 'getAll',
			},
			{
				displayName: 'Printer Name or ID',
				name: 'printer',
				type: 'options',
				typeOptions: { loadOptionsMethod: 'getPrinters' },
				required: true,
				default: '',
				description:
					'Choose from the list, or specify the serial number using an <a href="https://docs.n8n.io/code/expressions/">expression</a>. Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
				displayOptions: { show: { resource: ['printer'] }, hide: { operation: ['getAll'] } },
			},
			{
				displayName: 'Light Mode',
				name: 'lightMode',
				required: true,
				type: 'options',
				options: [
					{ name: 'On', value: 'on' },
					{ name: 'Off', value: 'off' },
				],
				default: 'on',
				displayOptions: { show: { resource: ['printer'], operation: ['setLight'] } },
			},
			{
				displayName: 'Speed',
				name: 'speedLevel',
				required: true,
				type: 'options',
				options: [
					{ name: 'Silent (50%)', value: '1' },
					{ name: 'Standard (100%)', value: '2' },
					{ name: 'Sport (124%)', value: '3' },
					{ name: 'Ludicrous (166%)', value: '4' },
				],
				default: '2',
				displayOptions: { show: { resource: ['printer'], operation: ['setSpeed'] } },
			},
			{
				displayName: 'G-Code',
				name: 'gcode',
				type: 'string',
				typeOptions: { rows: 4 },
				default: '',
				required: true,
				placeholder: 'M104 S0',
				description: 'One or more G-code lines. Use with care: the printer executes them directly.',
				displayOptions: { show: { resource: ['printer'], operation: ['gcode'] } },
			},
			{
				displayName: 'Simplify',
				name: 'simplify',
				type: 'boolean',
				default: true,
				description:
					'Whether to return a simplified version of the status instead of the raw report (60+ fields)',
				displayOptions: { show: { resource: ['printer'], operation: ['getStatus'] } },
			},
			{
				displayName: 'Limit',
				name: 'limit',
				type: 'number',
				typeOptions: { minValue: 1, maxValue: 100 },
				default: 50,
				description: 'Max number of results to return',
				displayOptions: { show: { resource: ['task'] } },
			},
			{
				displayName: 'Filters',
				name: 'filters',
				type: 'collection',
				placeholder: 'Add Filter',
				default: {},
				displayOptions: { show: { resource: ['task'] } },
				options: [
					{
						displayName: 'Printer Name or ID',
						name: 'printer',
						type: 'options',
						typeOptions: { loadOptionsMethod: 'getPrinters' },
						default: '',
						description:
							'Only return tasks of this printer. Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
					},
				],
			},
		],
	};

	methods = {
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

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const returnData: INodeExecutionData[] = [];

		for (let i = 0; i < items.length; i++) {
			try {
				const resource = this.getNodeParameter('resource', i) as string;
				const operation = this.getNodeParameter('operation', i) as string;

				if (resource === 'printer' && operation === 'getAll') {
					const res = await bambuApiRequest.call(this, 'GET', '/v1/iot-service/api/user/bind');
					for (const d of (res.devices as IDataObject[]) ?? []) {
						// never leak the LAN access code into workflow data
						const device = { ...d };
						delete device.dev_access_code;
						returnData.push({ json: device, pairedItem: { item: i } });
					}
				} else if (resource === 'printer' && operation === 'getStatus') {
					const serial = this.getNodeParameter('printer', i) as string;
					const simplify = this.getNodeParameter('simplify', i) as boolean;
					const status = await fetchPrinterStatus.call(this, serial);
					returnData.push({
						json: simplify ? simplifyStatus(serial, status) : { serial, ...status },
						pairedItem: { item: i },
					});
				} else if (resource === 'printer' && COMMANDS.includes(operation)) {
					const serial = this.getNodeParameter('printer', i) as string;
					const res = await sendPrinterCommand.call(
						this,
						serial,
						buildCommand.call(this, operation, i),
					);
					if (res.acknowledged && res.result && String(res.result).toLowerCase() !== 'success') {
						throw new NodeOperationError(
							this.getNode(),
							`Printer rejected "${operation}": ${res.reason || res.result}`,
							{ itemIndex: i },
						);
					}
					returnData.push({ json: { serial, operation, ...res }, pairedItem: { item: i } });
				} else if (resource === 'task' && operation === 'getAll') {
					const filters = this.getNodeParameter('filters', i, {}) as { printer?: string };
					const deviceId = filters.printer;
					const limit = this.getNodeParameter('limit', i) as number;
					const qs: IDataObject = { limit };
					if (deviceId) qs.deviceId = deviceId;
					const res = await bambuApiRequest.call(this, 'GET', '/v1/user-service/my/tasks', qs);
					const tasks = (res.tasks ?? res.hits) as IDataObject[] | undefined;
					for (const t of Array.isArray(tasks) ? tasks : []) {
						returnData.push({ json: t, pairedItem: { item: i } });
					}
				} else {
					throw new NodeOperationError(
						this.getNode(),
						`Unsupported operation: ${resource}.${operation}`,
						{
							itemIndex: i,
						},
					);
				}
			} catch (error) {
				if (this.continueOnFail()) {
					returnData.push({ json: { error: (error as Error).message }, pairedItem: { item: i } });
					continue;
				}
				if (
					(error as { httpCode?: string }).httpCode ||
					(error as { response?: unknown }).response
				) {
					throw new NodeApiError(this.getNode(), error as JsonObject, { itemIndex: i });
				}
				throw new NodeOperationError(this.getNode(), error as Error, { itemIndex: i });
			}
		}

		return [returnData];
	}
}
