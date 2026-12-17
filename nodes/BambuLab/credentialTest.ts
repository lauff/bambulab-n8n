import type {
	ICredentialTestFunctions,
	ICredentialsDecrypted,
	INodeCredentialTestResult,
} from 'n8n-workflow';

import { fetchPrinterStatus, lanTarget, type LanCredentials } from './transport';

/** Credential test for the LAN credential: connects via MQTT and reads one status report. */
export async function testLanConnection(
	this: ICredentialTestFunctions,
	credential: ICredentialsDecrypted,
): Promise<INodeCredentialTestResult> {
	try {
		await fetchPrinterStatus(lanTarget(credential.data as unknown as LanCredentials), 10_000);
		return { status: 'OK', message: 'Connected to printer' };
	} catch (error) {
		return { status: 'Error', message: (error as Error).message };
	}
}
