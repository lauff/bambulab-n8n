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

import { bambuApiRequest, fetchPrinterStatus } from './transport';
import { simplifyStatus } from './status';

export class BambuLab implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Bambu Lab',
		name: 'bambuLab',
		icon: { light: 'file:bambulab.svg', dark: 'file:bambulab.dark.svg' },
		group: ['input'],
		version: [1],
		subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
		description: 'Read status and history of Bambu Lab 3D printers via the Bambu Cloud',
		defaults: { name: 'Bambu Lab' },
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
				description: 'Choose from the list, or specify the serial number using an <a href="https://docs.n8n.io/code/expressions/">expression</a>. Choose from the list, or specify an ID using an <a href="https://docs.n8n.io/code/expressions/">expression</a>.',
				displayOptions: { show: { resource: ['printer'], operation: ['getStatus'] } },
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
				} else if (resource === 'task' && operation === 'getAll') {
					const filters = this.getNodeParameter('filters', i, {}) as { printer?: string };
					const deviceId = filters.printer;
					const limit = this.getNodeParameter('limit', i) as number;
					const qs: IDataObject = { limit };
					if (deviceId) qs.deviceId = deviceId;
					const res = await bambuApiRequest.call(this, 'GET', '/v1/user-service/my/tasks', qs);
					for (const t of (res.tasks as IDataObject[]) ?? []) {
						returnData.push({ json: t, pairedItem: { item: i } });
					}
				} else {
					throw new NodeOperationError(this.getNode(), `Unsupported operation: ${resource}.${operation}`, {
						itemIndex: i,
					});
				}
			} catch (error) {
				if (this.continueOnFail()) {
					returnData.push({ json: { error: (error as Error).message }, pairedItem: { item: i } });
					continue;
				}
				if ((error as { httpCode?: string }).httpCode || (error as { response?: unknown }).response) {
					throw new NodeApiError(this.getNode(), error as JsonObject, { itemIndex: i });
				}
				throw new NodeOperationError(this.getNode(), error as Error, { itemIndex: i });
			}
		}

		return [returnData];
	}
}
