import type {
	IAuthenticateGeneric,
	ICredentialTestRequest,
	ICredentialType,
	INodeProperties,
	Icon,
} from 'n8n-workflow';

export class BambuLabCloudApi implements ICredentialType {
	name = 'bambuLabCloudApi';

	displayName = 'Bambu Lab Cloud API';

	icon: Icon = {
		light: 'file:../nodes/BambuLab/bambulab.svg',
		dark: 'file:../nodes/BambuLab/bambulab.dark.svg',
	};

	documentationUrl = 'https://github.com/lauff/bambulab-n8n#credentials';

	properties: INodeProperties[] = [
		{
			displayName: 'Region',
			name: 'region',
			type: 'options',
			options: [
				{ name: 'Global (Europe, America, …)', value: 'global' },
				{ name: 'China', value: 'china' },
			],
			default: 'global',
		},
		{
			displayName: 'Access Token',
			name: 'accessToken',
			type: 'string',
			typeOptions: { password: true },
			default: '',
			required: true,
			description:
				'Bambu Cloud access token. Get one with the login helper described in the README (token is valid for about 3 months).',
		},
		{
			displayName: 'User ID',
			name: 'userId',
			type: 'string',
			default: '',
			description:
				'Your numeric Bambu user ID (without "u_"). Leave empty to detect it automatically from the token.',
		},
	];

	authenticate: IAuthenticateGeneric = {
		type: 'generic',
		properties: {
			headers: {
				Authorization: '=Bearer {{$credentials.accessToken}}',
			},
		},
	};

	test: ICredentialTestRequest = {
		request: {
			baseURL:
				'={{$credentials.region === "china" ? "https://api.bambulab.cn" : "https://api.bambulab.com"}}',
			url: '/v1/iot-service/api/user/bind',
			method: 'GET',
		},
	};
}
