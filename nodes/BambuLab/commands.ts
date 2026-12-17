import type { IDataObject } from 'n8n-workflow';

/** Builds MQTT command payloads. Formats follow https://github.com/Doridian/OpenBambuAPI */

export const simplePrintCommand = (command: 'pause' | 'resume' | 'stop'): IDataObject => ({
	print: { command, param: '' },
});

export const printSpeed = (level: string): IDataObject => ({
	print: { command: 'print_speed', param: level },
});

export const gcodeLine = (gcode: string): IDataObject => ({
	print: { command: 'gcode_line', param: `${gcode.trim()}\n` },
});

export const light = (node: string, mode: string): IDataObject => ({
	system: {
		command: 'ledctrl',
		led_node: node,
		led_mode: mode,
		led_on_time: 500,
		led_off_time: 500,
		loop_times: 0,
		interval_time: 0,
	},
});

export function temperature(heater: 'nozzle' | 'bed', celsius: number): IDataObject {
	const t = Math.round(celsius);
	if (t < 0 || t > (heater === 'nozzle' ? 320 : 120)) {
		throw new Error(`Temperature ${t} °C is out of range for the ${heater}`);
	}
	return gcodeLine(heater === 'nozzle' ? `M104 S${t}` : `M140 S${t}`);
}

/** Fan speed in percent → M106 P<fan> S<0-255>. P1 = part cooling, P2 = aux, P3 = chamber. */
export function fan(fanId: '1' | '2' | '3', percent: number): IDataObject {
	const p = Math.min(100, Math.max(0, percent));
	return gcodeLine(`M106 P${fanId} S${Math.round((p / 100) * 255)}`);
}

/** Loads filament from an AMS tray. Global tray id = AMS unit * 4 + slot; 254 = external spool. */
export const amsLoad = (trayId: number, targetTemp: number): IDataObject => ({
	print: {
		command: 'ams_change_filament',
		target: trayId,
		curr_temp: targetTemp,
		tar_temp: targetTemp,
	},
});

/** Unloads the current filament (target 255 = no tray). */
export const amsUnload = (): IDataObject => ({
	print: { command: 'ams_change_filament', target: 255, curr_temp: 220, tar_temp: 220 },
});

export interface StartPrintOptions {
	file: string;
	plate: number;
	useAms: boolean;
	amsMapping: number[];
	timelapse: boolean;
	bedLeveling: boolean;
	flowCalibration: boolean;
	vibrationCalibration: boolean;
	urlPrefix: string;
}

/** Starts a print of a file that already is on the printer's SD card. */
export function startPrint(o: StartPrintOptions): IDataObject {
	const file = o.file.replace(/^\/+/, '');
	if (/\.gcode$/i.test(file)) {
		return { print: { command: 'gcode_file', param: `/${file}` } };
	}
	const name = file.split('/').pop() ?? file;
	return {
		print: {
			command: 'project_file',
			param: `Metadata/plate_${o.plate}.gcode`,
			url: `${o.urlPrefix}${file}`,
			file: name,
			subtask_name: name.replace(/\.gcode\.3mf$|\.3mf$/i, ''),
			project_id: '0',
			profile_id: '0',
			task_id: '0',
			subtask_id: '0',
			md5: '',
			bed_type: 'auto',
			timelapse: o.timelapse,
			bed_levelling: o.bedLeveling,
			bed_leveling: o.bedLeveling,
			flow_cali: o.flowCalibration,
			vibration_cali: o.vibrationCalibration,
			layer_inspect: false,
			use_ams: o.useAms,
			ams_mapping: o.useAms ? o.amsMapping : [],
		},
	};
}

export function parseAmsMapping(input: string): number[] {
	if (!input.trim()) return [];
	return input.split(',').map((s) => {
		const n = Number(s.trim());
		if (!Number.isInteger(n)) throw new Error(`Invalid AMS mapping entry: "${s}"`);
		return n;
	});
}
