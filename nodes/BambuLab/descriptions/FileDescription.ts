import type { INodeProperties } from 'n8n-workflow';

import { printOptionsCollection } from './PrintOptions';

const show = (operation: string[]) => ({ show: { resource: ['file'], operation } });

export const fileProperties: INodeProperties[] = [
	{
		displayName: 'Operation',
		name: 'operation',
		type: 'options',
		noDataExpression: true,
		displayOptions: { show: { resource: ['file'] } },
		options: [
			{
				name: 'Delete',
				value: 'delete',
				description: 'Delete a file from the SD card',
				action: 'Delete a file',
			},
			{
				name: 'Get Many',
				value: 'getAll',
				description: 'List files on the SD card',
				action: 'Get many files',
			},
			{
				name: 'Upload',
				value: 'upload',
				description: 'Upload a file (e.g. .gcode.3mf) to the SD card',
				action: 'Upload a file',
			},
		],
		default: 'upload',
	},
	{
		displayName: 'Input Binary Field',
		name: 'binaryPropertyName',
		type: 'string',
		required: true,
		default: 'data',
		hint: 'The name of the input binary field containing the file to upload',
		displayOptions: show(['upload']),
	},
	{
		displayName: 'File Name on Printer',
		name: 'remoteName',
		type: 'string',
		default: '',
		placeholder: 'model.gcode.3mf',
		description: 'Leave empty to use the name of the binary file',
		displayOptions: show(['upload']),
	},
	{
		displayName: 'Start Print After Upload',
		name: 'startAfterUpload',
		type: 'boolean',
		default: false,
		description: 'Whether to start printing the file right after the upload',
		displayOptions: show(['upload']),
	},
	printOptionsCollection({
		show: { resource: ['file'], operation: ['upload'], startAfterUpload: [true] },
	}),
	{
		displayName: 'Directory',
		name: 'directory',
		type: 'string',
		default: '/',
		displayOptions: show(['getAll']),
	},
	{
		displayName: 'Path',
		name: 'path',
		type: 'string',
		required: true,
		default: '',
		placeholder: '/model.gcode.3mf',
		displayOptions: show(['delete']),
	},
];
