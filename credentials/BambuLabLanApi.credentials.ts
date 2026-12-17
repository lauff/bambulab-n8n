import type { ICredentialType, INodeProperties, Icon } from 'n8n-workflow';

export class BambuLabLanApi implements ICredentialType {
	name = 'bambuLabLanApi';

	displayName = 'Bambu Lab LAN API';

	icon: Icon = {
		light: 'file:../nodes/BambuLab/bambulab.svg',
		dark: 'file:../nodes/BambuLab/bambulab.dark.svg',
	};

	documentationUrl = 'https://github.com/lauff/bambulab-n8n#lan-mode';

	properties: INodeProperties[] = [
		{
			displayName: 'Printer IP / Host',
			name: 'host',
			type: 'string',
			default: '',
			required: true,
			placeholder: '192.168.1.50',
		},
		{
			displayName: 'Serial Number',
			name: 'serial',
			type: 'string',
			default: '',
			required: true,
			description: 'Printer serial number (printer display: Settings → Device, or Bambu Studio)',
		},
		// eslint-disable-next-line @n8n/community-nodes/credential-unnecessary-password -- the access code grants full printer control
		{
			displayName: 'Access Code',
			name: 'accessCode',
			type: 'string',
			typeOptions: { password: true },
			default: '',
			required: true,
			description: 'LAN access code shown on the printer display (Settings → Network / LAN)',
		},
	];
}
