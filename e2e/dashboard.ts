import { type ChildProcess, spawn } from 'node:child_process';
import { randomBytes, randomInt } from 'node:crypto';
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import {
    createServer,
    type IncomingMessage,
    request as sendRequest,
    type Server,
    type ServerResponse,
} from 'node:http';
import { createRequire } from 'node:module';
import { extname, join } from 'node:path';

import { Api } from './api';
import { BACKEND, run } from './setup';

const APP = join(__dirname, '../dist/lords-regiment-dashboard/browser');

const TYPES: Record<string, string> = {
    '.css': 'text/css',
    '.html': 'text/html',
    '.ico': 'image/x-icon',
    '.jpg': 'image/jpeg',
    '.js': 'text/javascript',
    '.json': 'application/json',
    '.png': 'image/png',
    '.svg': 'image/svg+xml',
    '.webp': 'image/webp',
    '.woff2': 'font/woff2',
};

/** What the API answered to a browser. */
export interface Answer {
    /** Such as "POST /api/game-server/configs/check". */
    question: string;
    text: string;
}

/** The whole dashboard on this computer, with a game server and a Discord that are only simulated. */
export interface Dashboard {
    address: string;
    /** Everything the browsers were told, which is where a password would leave the API. */
    answers: Answer[];
    /** The API, without a browser in between. */
    api: Api;
    /** What the API wrote into its log. */
    log(): string;
    stop(): Promise<void>;
}

/** Each number has a database of its own, which is empty when this starts. */
export async function startDashboard(number: number): Promise<Dashboard> {
    const database = `lords_dashboard_approval_${number}`;
    const answers: Answer[] = [];
    const apiPort = await freePort();
    const site = createServer((request, response) => {
        void answerBrowser(request, response, apiPort, answers);
    });
    const address = `http://127.0.0.1:${await listen(site)}`;
    const env = environment({ address, apiPort, database });

    await onMySql(`DROP DATABASE IF EXISTS ${database}`);
    await onMySql(`CREATE DATABASE ${database} CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
    const compiled = process.env['APPROVAL_API']!;
    // The API reads a file .env from the folder that it is started in. This one has none, so
    // whatever is in the one of the backend can't lead to a real game server.
    const options = { cwd: compiled, env };
    await run(
        join(BACKEND, 'node_modules/typeorm/cli.js'),
        ['migration:run', '--dataSource', join(compiled, 'database/data-source.js')],
        options,
    );
    await run(join(compiled, 'database/scripts/seed.js'), [], options);

    const running = spawn(process.execPath, [join(compiled, 'main.js')], {
        ...options,
        stdio: ['ignore', 'pipe', 'pipe'],
    });
    let log = '';
    for (const stream of [running.stdout, running.stderr]) {
        stream.setEncoding('utf8').on('data', (text: string) => (log += text));
    }
    const stop = async () => {
        if (running.exitCode === null && running.kill()) await once(running, 'exit');
        site.closeAllConnections();
        site.close();
        await onMySql(`DROP DATABASE ${database}`);
    };
    try {
        const api = new Api(`http://127.0.0.1:${apiPort}/api`);
        await isUp(running, api);
        await expectSimulatedServer(api);
        return { address, answers, api, log: () => log, stop };
    } catch (error) {
        await stop();
        throw new Error(`The API could not be used.\n${log}`, { cause: error });
    }
}

function environment(run: { address: string; apiPort: number; database: string }) {
    const env = {
        ...process.env,
        ...mySql(),
        DB_DATABASE: run.database,
        // Lets the API's compiled files find its packages.
        NODE_PATH: join(BACKEND, 'node_modules'),
        // Also switches off the limits for requests, because a test clicks faster than people.
        NODE_ENV: 'test',
        PORT: String(run.apiPort),
        JWT_SECRET: randomBytes(32).toString('hex'),
        ENCRYPTION_KEY: randomBytes(32).toString('hex'),
        FRONTEND_URL: run.address,
        CORS_ORIGINS: run.address,
        FRONTEND_AUTH_SUCCESS_REDIRECT: `${run.address}/auth/callback`,
        FRONTEND_AUTH_FAILURE_REDIRECT: `${run.address}/login`,
        DISCORD_CALLBACK_URL: `${run.address}/api/auth/discord/callback`,
        DISCORD_MOCK: 'true',
        DISCORD_CLIENT_ID: '',
        DISCORD_CLIENT_SECRET: '',
        DISCORD_BOT_MOCK: 'true',
        DISCORD_BOT_TOKEN: '',
        DISCORD_GUILD_ID: '',
        // Empty: the regiment is set up already, with the simulated owner in it.
        OWNER_DISCORD_ID: '',
        GAME_PANEL_MOCK: 'true',
        GAME_PANEL_API_KEY: '',
        GAME_PANEL_URL: '',
        GAME_PANEL_SERVER_ID: '',
    };
    if (env.GAME_PANEL_MOCK !== 'true' || env.GAME_PANEL_API_KEY !== '') {
        throw new Error('Without the simulated game server these tests would change the real one.');
    }
    return env;
}

/** Before anybody can click on anything. */
async function expectSimulatedServer(api: Api): Promise<void> {
    const { name, address } = await (await api.as('owner')).status();
    if (name !== 'Mock Holdfast Server' || !address?.startsWith('203.0.113.10:')) {
        throw new Error('This is not the simulated game server, so the tests stop here.');
    }
}

// ── MySQL ────────────────────────────────────────────────────────────────────

/** Without other settings, the one of the backend's docker-compose.yml. */
function mySql() {
    const { DB_HOST, DB_PORT, DB_USERNAME, DB_PASSWORD } = process.env;
    return {
        DB_HOST: DB_HOST ?? '127.0.0.1',
        DB_PORT: DB_PORT ?? '3307',
        DB_USERNAME: DB_USERNAME ?? 'root',
        DB_PASSWORD: DB_PASSWORD ?? 'devpassword',
    };
}

async function onMySql(statement: string): Promise<void> {
    const { createConnection } = createRequire(join(BACKEND, 'package.json'))('mysql2/promise') as {
        createConnection(options: object): Promise<{
            query(sql: string): Promise<unknown>;
            end(): Promise<void>;
        }>;
    };
    const { DB_HOST: host, DB_PORT: port, DB_USERNAME: user, DB_PASSWORD: password } = mySql();
    const connection = await createConnection({ host, port, user, password }).catch((cause) => {
        throw new Error(
            `There is no MySQL at ${host}:${port}. Run "docker compose up -d db" in ${BACKEND}, or set DB_HOST, DB_PORT, DB_USERNAME and DB_PASSWORD.`,
            { cause },
        );
    });
    await connection.query(statement).finally(() => connection.end());
}

// ── The site in front of the API ─────────────────────────────────────────────

/** Stands in for Caddy and nginx: the built app with the live site's content policy, and `/api`. */
async function answerBrowser(
    request: IncomingMessage,
    response: ServerResponse,
    apiPort: number,
    answers: Answer[],
): Promise<void> {
    const path = decodeURIComponent(new URL(request.url!, 'http://localhost').pathname);
    if (path.startsWith('/api/')) return passOn(request, response, apiPort, answers);
    const file = extname(path) ? path : '/index.html';
    try {
        const content = await readFile(join(APP, file));
        response.writeHead(200, {
            'content-type': TYPES[extname(file)] ?? 'application/octet-stream',
            'content-security-policy': livePolicy(),
        });
        response.end(content);
    } catch {
        response.writeHead(404).end();
    }
}

function passOn(
    request: IncomingMessage,
    response: ServerResponse,
    port: number,
    answers: Answer[],
): void {
    const { method, url, headers } = request;
    const question = sendRequest({ host: '127.0.0.1', port, method, path: url, headers });
    question.on('response', (answer) => {
        const parts: Buffer[] = [];
        answer.on('data', (part: Buffer) => parts.push(part));
        answer.on('end', () => {
            const content = Buffer.concat(parts);
            answers.push({ question: `${method} ${url}`, text: content.toString() });
            response.writeHead(answer.statusCode!, answer.headers).end(content);
        });
    });
    question.on('error', () => response.writeHead(502).end());
    request.pipe(question);
}

function livePolicy(): string {
    const caddyfile = readFileSync(join(BACKEND, 'Caddyfile'), 'utf8');
    const [, policy] = /header Content-Security-Policy "([^"]+)"/.exec(caddyfile)!;
    // The addresses of the storage are only known on the live site.
    return policy.replace(/ \{\$\w+\}/g, '');
}

// ── Small parts ──────────────────────────────────────────────────────────────

/**
 * Not at a port that the system picks: that can be one of those below 10081 that browsers refuse
 * to open.
 */
async function listen(server: Server): Promise<number> {
    const port = randomInt(20_000, 60_000);
    try {
        server.listen(port, '127.0.0.1');
        await once(server, 'listening');
        return port;
    } catch {
        // Somebody else has it.
        return listen(server);
    }
}

async function freePort(): Promise<number> {
    const server = createServer();
    const port = await listen(server);
    server.close();
    return port;
}

async function isUp(running: ChildProcess, api: Api): Promise<void> {
    for (let attempt = 0; attempt < 300; attempt++) {
        if (running.exitCode !== null) break;
        if (await api.isUp()) return;
        await new Promise((done) => setTimeout(done, 100));
    }
    throw new Error('The API did not start.');
}
