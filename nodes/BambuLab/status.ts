import type { IDataObject } from 'n8n-workflow';

const num = (v: unknown) => (v === undefined || v === null || v === '' ? undefined : Number(v));

/** Turns the raw MQTT `print` report into a compact, workflow-friendly object. */
export function simplifyStatus(serial: string, p: IDataObject): IDataObject {
	const amsUnits = ((p.ams as IDataObject | undefined)?.ams as IDataObject[] | undefined) ?? [];
	const lights = (p.lights_report as IDataObject[] | undefined) ?? [];
	return {
		serial,
		state: p.gcode_state,
		progress: num(p.mc_percent),
		remainingMinutes: num(p.mc_remaining_time),
		layer: num(p.layer_num),
		totalLayers: num(p.total_layer_num),
		jobName: p.subtask_name || undefined,
		taskId: p.task_id || undefined,
		temperatures: {
			nozzle: num(p.nozzle_temper),
			nozzleTarget: num(p.nozzle_target_temper),
			bed: num(p.bed_temper),
			bedTarget: num(p.bed_target_temper),
			chamber: num(p.chamber_temper),
		},
		speedLevel: num(p.spd_lvl),
		printError: num(p.print_error),
		hms: p.hms ?? [],
		chamberLight: lights.find((l) => l.node === 'chamber_light')?.mode,
		ams: amsUnits.map((u) => ({
			id: u.id,
			humidity: num(u.humidity),
			temperature: num(u.temp),
			trays: ((u.tray as IDataObject[] | undefined) ?? []).map((t) => ({
				id: t.id,
				type: t.tray_type,
				color: t.tray_color,
				remainPercent: num(t.remain),
			})),
		})),
		externalSpool: p.vt_tray
			? { type: (p.vt_tray as IDataObject).tray_type, color: (p.vt_tray as IDataObject).tray_color }
			: undefined,
		wifiSignal: p.wifi_signal,
	};
}
