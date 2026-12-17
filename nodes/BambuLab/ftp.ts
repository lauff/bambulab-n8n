import { Readable } from 'node:stream';
import { Client, type FileInfo } from 'basic-ftp';

import type { LanCredentials } from './transport';

/**
 * Bambu printers expose their SD card via implicit FTPS on port 990
 * (user `bblp`, password = LAN access code, self-signed certificate).
 */
async function withFtp<T>(creds: LanCredentials, fn: (c: Client) => Promise<T>): Promise<T> {
	const client = new Client(30_000);
	try {
		await client.access({
			host: creds.host.trim(),
			port: 990,
			user: 'bblp',
			password: creds.accessCode.trim(),
			secure: 'implicit',
			secureOptions: { rejectUnauthorized: false },
		});
		return await fn(client);
	} finally {
		client.close();
	}
}

const normalize = (p: string) => '/' + p.replace(/^\/+/, '');

export async function uploadFile(
	creds: LanCredentials,
	remotePath: string,
	data: Buffer,
): Promise<{ path: string; size: number }> {
	const path = normalize(remotePath);
	await withFtp(creds, async (c) => {
		await c.uploadFrom(Readable.from(data), path);
	});
	return { path, size: data.length };
}

export async function listFiles(creds: LanCredentials, dir = '/'): Promise<FileInfo[]> {
	return await withFtp(creds, async (c) => await c.list(normalize(dir)));
}

export async function deleteFile(creds: LanCredentials, remotePath: string): Promise<void> {
	await withFtp(creds, async (c) => {
		await c.remove(normalize(remotePath));
	});
}
