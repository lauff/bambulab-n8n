import type { INodeProperties } from 'n8n-workflow';

/** Shared options for starting a print (Printer → Start Print and File → Upload). */
export const printOptionsCollection = (
	show: INodeProperties['displayOptions'],
): INodeProperties => ({
	displayName: 'Print Options',
	name: 'printOptions',
	type: 'collection',
	placeholder: 'Add Option',
	default: {},
	displayOptions: show,
	options: [
		{
			displayName: 'AMS Mapping',
			name: 'amsMapping',
			type: 'string',
			default: '0',
			description:
				'Comma-separated AMS tray IDs, one per filament used in the file, in order (e.g. "0,2"). Tray ID = AMS unit × 4 + slot.',
		},
		{
			displayName: 'Bed Leveling',
			name: 'bedLeveling',
			type: 'boolean',
			default: true,
			description: 'Whether to run auto bed leveling before printing',
		},
		{
			displayName: 'File URL Prefix',
			name: 'urlPrefix',
			type: 'string',
			default: 'ftp:///',
			description:
				'How the printer addresses its SD card. "ftp:///" works for P/A series, X1 models may need "file:///sdcard/".',
		},
		{
			displayName: 'Flow Calibration',
			name: 'flowCalibration',
			type: 'boolean',
			default: false,
			description: 'Whether to run flow dynamics calibration',
		},
		{
			displayName: 'Plate Number',
			name: 'plate',
			type: 'number',
			typeOptions: { minValue: 1 },
			default: 1,
			description: 'Which plate of the 3MF project to print',
		},
		{
			displayName: 'Timelapse',
			name: 'timelapse',
			type: 'boolean',
			default: false,
			description: 'Whether to record a timelapse',
		},
		{
			displayName: 'Use AMS',
			name: 'useAms',
			type: 'boolean',
			default: true,
			description: 'Whether to feed filament from the AMS (off = external spool)',
		},
		{
			displayName: 'Vibration Calibration',
			name: 'vibrationCalibration',
			type: 'boolean',
			default: false,
			description: 'Whether to run vibration compensation calibration',
		},
	],
});
