import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

/** The repository of the API, next to this one. */
export const BACKEND = join(__dirname, '../../lords-dashboard-backend');

/** Compiles the API for all tests. Its own build folder stays as it is, somebody may be using it. */
export default async function setUp(): Promise<() => Promise<void>> {
    const compiler = join(BACKEND, 'node_modules/typescript/bin/tsc');
    if (!existsSync(compiler)) {
        throw new Error(
            `The approval test runs the API as well. Run "npm ci" in ${BACKEND} first.`,
        );
    }
    const folder = await mkdtemp(join(tmpdir(), 'lords-approval-'));
    const removeFolder = () => rm(folder, { recursive: true });
    await run(compiler, [
        ...['--project', join(BACKEND, 'tsconfig.build.json'), '--outDir', folder],
        ...['--incremental', 'false', '--declaration', 'false', '--sourceMap', 'false'],
    ]).catch(async (error) => {
        await removeFolder();
        throw error;
    });
    process.env['APPROVAL_API'] = folder;
    return removeFolder;
}

/** Runs a script of Node to its end, and says what it wrote if that is a failure. */
export async function run(
    script: string,
    args: string[],
    options: { cwd?: string; env?: NodeJS.ProcessEnv } = {},
): Promise<void> {
    try {
        await promisify(execFile)(process.execPath, [script, ...args], options);
    } catch (error) {
        const { stdout, stderr } = error as { stdout: string; stderr: string };
        throw new Error(`${script} failed.\n${stdout}\n${stderr}`, { cause: error });
    }
}
