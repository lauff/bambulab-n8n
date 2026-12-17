// Cloud support disabled: this node needs the `mqtt` runtime dependency (MQTT is the only way
// to get live printer status), which n8n Cloud does not allow. It targets self-hosted n8n,
// where community nodes with dependencies install fine.
import { configWithoutCloudSupport } from '@n8n/node-cli/eslint';

export default [
	...configWithoutCloudSupport,
	{
		files: ['package.json'],
		rules: { '@n8n/community-nodes/no-runtime-dependencies': 'off' },
	},
];
