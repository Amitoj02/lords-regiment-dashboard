import type {
    ConfigDetail,
    ConfigDownload,
    ConfigHistory,
    ConfigList,
    ConfigSummary,
    DraftFile,
    SavedConfigDraft,
} from '../src/app/core/models/game-config.model';
import type { GameServerStatus } from '../src/app/core/models/game-server.model';

const CONFIGS = '/game-server/configs';

/** Asks the API without a browser, to compare its answers with what a page says. */
export class Api {
    constructor(
        private readonly address: string,
        private readonly token?: string,
    ) {}

    async isUp(): Promise<boolean> {
        const answer = await fetch(`${this.address}/health`).catch(() => null);
        return !!answer?.ok;
    }

    /** The same API for somebody who signs in with the simulated Discord, which knows any name. */
    async as(name: string): Promise<Api> {
        const byHand = { redirect: 'manual' } as const;
        const discord = await fetch(`${this.address}/auth/discord?as=${name}`, byHand);
        const cookie = discord.headers.getSetCookie().join('; ');
        const back = await fetch(discord.headers.get('location')!, {
            ...byHand,
            headers: { cookie },
        });
        const { hash } = new URL(back.headers.get('location')!);
        return new Api(this.address, new URLSearchParams(hash.slice(1)).get('token')!);
    }

    /** Takes somebody into the regiment, as an admin. Only the owner can do that. */
    async enlist(name: string): Promise<void> {
        const applicant = await this.as(name);
        const { id } = await applicant.ask<{ id: string }>('POST', '/applications', {
            applicantName: name,
            inGameName: name,
            currentRegiment: 'None',
            howFound: 'A friend told me.',
            preferredClasses: 'Line Infantry',
            skillsToImprove: 'Staying in the line.',
            interestConfirmed: true,
            representativeNote: 'I want to help with the server.',
        });
        const owner = await this.as('owner');
        const { promotedMemberId } = await owner.ask<{ promotedMemberId: string }>(
            'POST',
            `/applications/${id}/approve`,
            {},
        );
        await owner.ask('POST', `/members/${promotedMemberId}/role`, { role: 'Admin' });
    }

    status(): Promise<GameServerStatus> {
        return this.ask('GET', '/game-server');
    }

    configs(): Promise<ConfigList> {
        return this.ask('GET', CONFIGS);
    }

    /** Compares everything with the server first. */
    check(): Promise<ConfigList> {
        return this.ask('POST', `${CONFIGS}/check`);
    }

    async config(title: string): Promise<ConfigSummary> {
        const { configs } = await this.configs();
        return configs.find((config) => config.title === title)!;
    }

    open(id: string, change?: number): Promise<ConfigDetail> {
        return this.ask('GET', `${CONFIGS}/${id}${change ? `?change=${change}` : ''}`);
    }

    history(id: string): Promise<ConfigHistory> {
        return this.ask('GET', `${CONFIGS}/${id}/history`);
    }

    saveDraft(id: string, basedOn: number | null, files: DraftFile[]): Promise<SavedConfigDraft> {
        return this.ask('PUT', `${CONFIGS}/${id}/draft`, { basedOn, files });
    }

    /** The exact text of one file after a change, with its passwords. */
    async download(id: string, change: number, file: string): Promise<string> {
        const { base64 } = await this.ask<ConfigDownload>('POST', `${CONFIGS}/${id}/download`, {
            change,
            file,
        });
        return Buffer.from(base64, 'base64').toString();
    }

    private async ask<T>(method: string, path: string, body?: object): Promise<T> {
        const answer = await fetch(`${this.address}${path}`, {
            method,
            headers: {
                authorization: `Bearer ${this.token}`,
                ...(body && { 'content-type': 'application/json' }),
            },
            body: body && JSON.stringify(body),
        });
        const text = await answer.text();
        if (!answer.ok) throw new Error(`${method} ${path}: ${answer.status} ${text}`);
        return JSON.parse(text) as T;
    }
}
