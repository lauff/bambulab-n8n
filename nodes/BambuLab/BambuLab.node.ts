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

import * as cmd from './commands';
import { testLanConnection } from './credentialTest';
import { deleteFile, listFiles, uploadFile } from './ftp';
import { simplifyStatus } from './status';
import {
	bambuApiRequest,
	fetchPrinterStatus,
	resolveTarget,
	sendPrinterCommand,
	type ConnectionType,
	type LanCredentials,
} from './transport';
import { printerProperties } from './descriptions/PrinterDescription';
import { fileProperties } from './descriptions/FileDescription';
import { taskProperties } from './descriptions/TaskDescription';

const STATUS_TEXT: Record<number, string> = { 1: 'printing', 2: 'finished', 3: 'failed' };

export class BambuLab implements INodeType {
	description: INodeTypeDescription = {
		displayName: 'Bambu Lab Cloud',
		name: 'bambuLab',
		icon: { light: 'file:bambulab.svg', dark: 'file:bambulab.dark.svg' },
		group: ['input'],
		version: [1],
		subtitle: '={{$parameter["operation"] + ": " + $parameter["resource"]}}',
		description: 'Read status of and control Bambu Lab 3D printers via the Bambu Cloud or LAN',
		defaults: { name: 'Bambu Lab Cloud' },
		inputs: [NodeConnectionTypes.Main],
		outputs: [NodeConnectionTypes.Main],
		usableAsTool: true,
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
					{
						name: 'Bambu Cloud',
						value: 'cloud',
						description: 'Via your Bambu account, works from anywhere',
					},
					{
						name: 'LAN',
						value: 'lan',
						description:
							'Directly to the printer in your network (IP + access code), needed for file upload',
					},
				],
				default: 'cloud',
			},
			{
				displayName: 'Resource',
				name: 'resource',
				type: 'options',
				noDataExpression: true,
				options: [
					{ name: 'File', value: 'file', description: 'Files on the printer SD card (LAN only)' },
					{ name: 'Print Task', value: 'task', description: 'Print history (Cloud only)' },
					{ name: 'Printer', value: 'printer' },
				],
				default: 'printer',
			},
			...printerProperties,
			...fileProperties,
			...taskProperties,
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
		credentialTest: { testLanConnection },
	};

	async execute(this: IExecuteFunctions): Promise<INodeExecutionData[][]> {
		const items = this.getInputData();
		const returnData: INodeExecutionData[] = [];

		for (let i = 0; i < items.length; i++) {
			try {
				const connection = this.getNodeParameter('connection', i, 'cloud') as ConnectionType;
				const resource = this.getNodeParameter('resource', i) as string;
				const operation = this.getNodeParameter('operation', i) as string;
				const cloudOnly = () => {
					if (connection !== 'cloud')
						throw new NodeOperationError(
							this.getNode(),
							`"${operation}" needs the Cloud connection`,
							{
								itemIndex: i,
							},
						);
				};
				const lanCreds = async () => {
					if (connection !== 'lan')
						throw new NodeOperationError(
							this.getNode(),
							'File operations need the LAN connection',
							{
								itemIndex: i,
							},
						);
					return (await this.getCredentials('bambuLabLanApi', i)) as unknown as LanCredentials;
				};
				const target = async () =>
					await resolveTarget.call(
						this,
						connection,
						connection !== 'lan' ? (this.getNodeParameter('printer', i) as string) : undefined,
					);
				const runCommand = async (payload: IDataObject) => {
					const t = await target();
					const res = await sendPrinterCommand(t, payload);
					if (res.acknowledged && res.result && String(res.result).toLowerCase() !== 'success') {
						throw new NodeOperationError(
							this.getNode(),
							`Printer rejected "${operation}": ${res.reason || res.result}`,
							{ itemIndex: i },
						);
					}
					return { serial: t.serial, operation, ...res };
				};
				const push = (json: IDataObject) => returnData.push({ json, pairedItem: { item: i } });

				if (resource === 'printer') {
					switch (operation) {
						case 'getAll': {
							cloudOnly();
							const res = await bambuApiRequest.call(this, 'GET', '/v1/iot-service/api/user/bind');
							for (const d of (res.devices as IDataObject[]) ?? []) {
								// never leak the LAN access code into workflow data
								const device = { ...d };
								delete device.dev_access_code;
								push(device);
							}
							break;
						}
						case 'getStatus': {
							const t = await target();
							const simplify = this.getNodeParameter('simplify', i) as boolean;
							const status = await fetchPrinterStatus(t);
							push(simplify ? simplifyStatus(t.serial, status) : { serial: t.serial, ...status });
							break;
						}
						case 'pause':
						case 'resume':
						case 'stop':
							push(await runCommand(cmd.simplePrintCommand(operation)));
							break;
						case 'setSpeed':
							push(
								await runCommand(cmd.printSpeed(this.getNodeParameter('speedLevel', i) as string)),
							);
							break;
						case 'setLight':
							push(
								await runCommand(
									cmd.light(
										this.getNodeParameter('lightNode', i, 'chamber_light') as string,
										this.getNodeParameter('lightMode', i) as string,
									),
								),
							);
							break;
						case 'setTemperature':
							push(
								await runCommand(
									cmd.temperature(
										this.getNodeParameter('heater', i) as 'nozzle' | 'bed',
										this.getNodeParameter('temperature', i) as number,
									),
								),
							);
							break;
						case 'setFan':
							push(
								await runCommand(
									cmd.fan(
										this.getNodeParameter('fan', i) as '1' | '2' | '3',
										this.getNodeParameter('fanSpeed', i) as number,
									),
								),
							);
							break;
						case 'amsLoad':
							push(
								await runCommand(
									cmd.amsLoad(
										this.getNodeParameter('trayId', i) as number,
										this.getNodeParameter('loadTemperature', i) as number,
									),
								),
							);
							break;
						case 'amsUnload':
							push(await runCommand(cmd.amsUnload()));
							break;
						case 'startPrint':
							push(await runCommand(cmd.startPrint(startPrintOptions.call(this, i, 'fileName'))));
							break;
						case 'gcode':
							push(await runCommand(cmd.gcodeLine(this.getNodeParameter('gcode', i) as string)));
							break;
						default:
							throw new NodeOperationError(this.getNode(), `Unsupported operation: ${operation}`, {
								itemIndex: i,
							});
					}
				} else if (resource === 'file') {
					const creds = await lanCreds();
					if (operation === 'upload') {
						const binaryProperty = this.getNodeParameter('binaryPropertyName', i) as string;
						const binary = this.helpers.assertBinaryData(i, binaryProperty);
						const data = await this.helpers.getBinaryDataBuffer(i, binaryProperty);
						const name = (this.getNodeParameter('remoteName', i, '') as string) || binary.fileName;
						if (!name) {
							throw new NodeOperationError(this.getNode(), 'No file name given', { itemIndex: i });
						}
						const uploaded = await uploadFile(creds, name, data);
						const result: IDataObject = { ...uploaded };
						if (this.getNodeParameter('startAfterUpload', i, false) as boolean) {
							const opts = startPrintOptions.call(this, i, undefined, uploaded.path);
							result.print = await runCommand(cmd.startPrint(opts));
						}
						push(result);
					} else if (operation === 'getAll') {
						const dir = this.getNodeParameter('directory', i, '/') as string;
						for (const f of await listFiles(creds, dir)) {
							push({
								name: f.name,
								size: f.size,
								isDirectory: f.isDirectory,
								modifiedAt: f.modifiedAt?.toISOString() ?? f.rawModifiedAt,
								path: `${dir.replace(/\/+$/, '')}/${f.name}`,
							});
						}
					} else if (operation === 'delete') {
						const path = this.getNodeParameter('path', i) as string;
						await deleteFile(creds, path);
						push({ path, deleted: true });
					}
				} else if (resource === 'task' && operation === 'getAll') {
					cloudOnly();
					const filters = this.getNodeParameter('filters', i, {}) as { printer?: string };
					const limit = this.getNodeParameter('limit', i) as number;
					const qs: IDataObject = { limit };
					if (filters.printer) qs.deviceId = filters.printer;
					const res = await bambuApiRequest.call(this, 'GET', '/v1/user-service/my/tasks', qs);
					const tasks = (res.hits ?? res.tasks) as IDataObject[] | undefined;
					for (const t of Array.isArray(tasks) ? tasks : []) {
						const start = t.startTime ? Date.parse(t.startTime as string) : NaN;
						const end = t.endTime ? Date.parse(t.endTime as string) : NaN;
						push({
							...t,
							statusText: STATUS_TEXT[Number(t.status)] ?? String(t.status),
							durationMinutes: Number.isFinite(end - start)
								? Math.round((end - start) / 60_000)
								: undefined,
						});
					}
				} else {
					throw new NodeOperationError(
						this.getNode(),
						`Unsupported operation: ${resource}.${operation}`,
						{ itemIndex: i },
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

function startPrintOptions(
	this: IExecuteFunctions,
	i: number,
	fileParam?: string,
	file?: string,
): cmd.StartPrintOptions {
	const o = this.getNodeParameter('printOptions', i, {}) as IDataObject;
	return {
		file: file ?? (this.getNodeParameter(fileParam ?? 'fileName', i) as string),
		plate: (o.plate as number) ?? 1,
		useAms: (o.useAms as boolean) ?? true,
		amsMapping: cmd.parseAmsMapping((o.amsMapping as string) ?? '0'),
		timelapse: (o.timelapse as boolean) ?? false,
		bedLeveling: (o.bedLeveling as boolean) ?? true,
		flowCalibration: (o.flowCalibration as boolean) ?? false,
		vibrationCalibration: (o.vibrationCalibration as boolean) ?? false,
		urlPrefix: (o.urlPrefix as string) ?? 'ftp:///',
	};
}
