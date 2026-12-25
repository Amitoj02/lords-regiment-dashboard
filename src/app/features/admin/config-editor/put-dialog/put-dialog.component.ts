import {
    ChangeDetectionStrategy,
    Component,
    DestroyRef,
    ElementRef,
    EventEmitter,
    HostListener,
    Injector,
    Input,
    Output,
    ViewChild,
    inject,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Observable, Subscription, catchError, map, of, switchMap, timeout } from 'rxjs';
import {
    ConfigSummary,
    GameConfigRef,
    PutPlan,
    PutPlanFile,
    PutRequest,
    PutResult,
    SecretChoice,
} from '../../../../core/models/game-config.model';
import { AuthService } from '../../../../core/services/auth.service';
import {
    GameConfigService,
    gameConfigErrorOf,
} from '../../../../core/services/game-config.service';
import { GameServerService } from '../../../../core/services/game-server.service';
import { keepFocus } from '../../../../shared/utils/keep-focus';
import { inWords, withOneEnd } from '../../game-server/config-words.util';
import { LiveVersions } from '../live-versions';

/** What the editor calls the settings that hold a password or webhook. */
const SECRET_NAMES: Record<string, string | undefined> = {
    server_admin_password: 'Admin password',
    server_password: 'Join password',
    discord_webhook_warning_id: 'Warning webhook ID',
    discord_webhook_warning_token: 'Warning webhook token',
    discord_webhook_banmute_id: 'Ban and mute webhook ID',
    discord_webhook_banmute_token: 'Ban and mute webhook token',
    'rc login': 'Password after rc login',
};

const SECRET_EFFECTS: Record<PutPlan['secrets'][number]['effect'], string> = {
    switched_on: 'is switched on',
    switched_off: 'is switched off',
    changed: 'changes',
};

const FILE_STATES: Record<PutResult['files'][number]['state'], string> = {
    on_server: 'on the server',
    not_written: 'not changed',
    cut_off: 'cut off',
    replaced: 'changed by somebody else',
    unknown: 'not known yet',
};

/** Nobody should wait longer than this to read how the put ended. */
const LONGEST_LOOK_MS = 5000;

/**
 * Shows what putting one stored change on the server would do, and does it. The
 * editor sends a draft with it, the history goes back to an earlier version.
 */
@Component({
    selector: 'app-config-put-dialog',
    templateUrl: './put-dialog.component.html',
    styleUrls: ['./put-dialog.component.scss'],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false,
})
export class PutDialogComponent {
    @Input({ required: true }) config!: ConfigSummary;
    /** The change whose files are sent: a draft, or the state to go back to. */
    @Input({ required: true }) change!: number;
    @Input({ required: true }) purpose!: 'put' | 'go-back';
    /** The change in words, such as "the version from 22 December, 21:05". */
    @Input({ required: true }) changeLabel!: string;
    /** What the page showed of the server. Only that may be replaced from here. */
    @Input({ required: true }) shown!: LiveVersions;

    /** The dialog is gone, whatever happened in it. */
    @Output() readonly closed = new EventEmitter<void>();
    /** The server answered. The dialog stays open to say how it went. */
    @Output() readonly finished = new EventEmitter<PutResult>();

    @ViewChild('dialog', { static: true }) private dialog!: ElementRef<HTMLDialogElement>;
    @ViewChild('heading', { static: true }) private heading!: ElementRef<HTMLElement>;

    phase: 'asking' | 'running' | 'finished' = 'asking';
    /** What would happen to the files that are chosen. Null before the first answer. */
    plan: PutPlan | null = null;
    /** The files that get replaced, and those that were left out. */
    files: PutPlanFile[] = [];
    /** Why there is no plan. */
    problem = '';
    /** Why the last attempt was refused. The server is as it was before then. */
    refusal = '';
    choices: Record<string, SecretChoice | undefined> = {};
    result: PutResult | null = null;
    /** The running server started with these texts, such as after going back to them. */
    isRunning = false;

    restart: 'offered' | 'sending' | 'sent' = 'offered';
    restartProblem = '';

    readonly fileStates = FILE_STATES;
    readonly secretEffects = SECRET_EFFECTS;

    private planning?: Subscription;
    /** Every file that is different on the server. Going back offers a choice among them. */
    private different: PutPlanFile[] = [];
    /** `shown`, without the files that this dialog has replaced itself. */
    private known: LiveVersions = {};
    private readonly leftOut = new Set<string>();
    /** The API stops asking for a secret once it knows the choice, but that can still change. */
    private askedFor: string[] = [];

    private readonly auth = inject(AuthService);
    private readonly configs = inject(GameConfigService);
    private readonly gameServer = inject(GameServerService);
    private readonly destroyRef = inject(DestroyRef);
    private readonly injector = inject(Injector);

    open(): void {
        this.known = { ...this.shown };
        this.phase = 'asking';
        this.refusal = '';
        this.choices = {};
        this.askedFor = [];
        this.leftOut.clear();
        this.result = null;
        this.restart = 'offered';
        this.restartProblem = '';
        this.dialog.nativeElement.showModal();
        this.look();
    }

    close(): void {
        this.dialog.nativeElement.close();
    }

    /** The question, and once there is an answer, how it ended. */
    get title(): string {
        const { title } = this.config;
        const isPut = this.purpose === 'put';
        switch (this.result?.outcome) {
            case undefined:
                return isPut ? `Put ${title} on the server?` : `Go back to ${this.changeLabel}?`;
            case 'done':
                return isPut ? `${title} is on the server` : `Went back to ${this.changeLabel}`;
            case 'nothing_to_do':
                return 'Nothing had to be changed';
            case 'not_written':
                return this.someArrived ? 'Not everything arrived' : `${title} did not arrive`;
            case 'cut_off':
                return `Only a part of ${title} arrived`;
            case 'replaced':
                return 'Your version is not on the server';
            case 'unknown':
                return `Not clear yet whether ${title} arrived`;
        }
    }

    /** Compares with the server's newest version, as far as the dashboard knows it. */
    look(): void {
        this.keepFocus();
        this.plan = null;
        this.files = [];
        this.different = [];
        this.load(
            this.preview().pipe(
                switchMap((plan) => {
                    this.different = plan.files;
                    for (const file of plan.files) {
                        if (this.isOptional(file) && file.changedElsewhereSince) {
                            this.leftOut.add(file.name);
                        }
                    }
                    return this.leftOut.size ? this.planForChosen() : this.withChoices(plan);
                }),
            ),
        );
    }

    /** While this is true, `plan` is about an earlier choice. */
    get isPlanning(): boolean {
        return this.planning?.closed === false;
    }

    /**
     * Nobody has seen yet what the server has now, so it must not be replaced unasked. It
     * says nothing about a file that the page never showed.
     */
    get hasMoved(): boolean {
        const { known, plan } = this;
        return !!plan?.files.some(
            ({ name }) => known[name] !== undefined && known[name] !== plan.expects[name],
        );
    }

    /** The main file is always part of it, and so is everything a draft holds. */
    isOptional(file: PutPlanFile): boolean {
        return this.purpose === 'go-back' && file.name !== this.config.file;
    }

    isChosen(file: PutPlanFile): boolean {
        return !this.leftOut.has(file.name);
    }

    toggle(file: PutPlanFile): void {
        if (this.isChosen(file)) this.leftOut.add(file.name);
        else this.leftOut.delete(file.name);
        this.load(this.planForChosen());
    }

    choose(name: string, choice: SecretChoice): void {
        this.choices[name] = choice;
        this.load(this.preview(this.secrets));
    }

    /** A new file replaces nothing, so it is not listed with those that do. */
    get groups(): { sentence: string; files: PutPlanFile[] }[] {
        const [added, replaced] = [true, false].map((isNew) =>
            this.files.filter((file) => file.isNew === isNew),
        );
        return [
            { sentence: 'These files on the server get replaced:', files: replaced },
            { sentence: 'These files go on the server:', files: added },
        ].filter(({ files }) => files.length);
    }

    linesOf({ isNew, linesChanged }: PutPlanFile): string {
        if (isNew) return 'New on the server';
        return linesChanged === 1 ? '1 line changes' : `${linesChanged} lines change`;
    }

    readersOf(readBy: GameConfigRef[]): string {
        const titles = inWords(readBy.map(({ title }) => title));
        return `${titles} ${readBy.length === 1 ? 'reads' : 'read'} this file too.`;
    }

    secretName(setting: string): string {
        return SECRET_NAMES[setting] ?? setting;
    }

    get whenItCounts(): string {
        return this.plan?.isStartConfig
            ? 'It counts from the next start, also when the server restarts by itself.'
            : withOneEnd(`It is used when someone switches to ${this.config.title}.`);
    }

    get secretsToChoose(): string[] {
        return [...new Set([...this.askedFor, ...(this.plan?.secretsToChoose ?? [])])];
    }

    /** A copy that was never on the server has no version of its own from before. */
    get isNewCopy(): boolean {
        return !this.config.onServer && !this.config.changedAt;
    }

    /** Why nothing can be put on the server yet, or an empty string. */
    get obstacle(): string {
        if (!this.chosen.length) return 'Choose at least one file.';
        if (this.secretsToChoose.some((name) => !this.choices[name])) {
            return 'Choose what to do with each password first.';
        }
        return '';
    }

    get canPut(): boolean {
        return !!this.plan && !this.plan.problems.length && !this.obstacle && !this.hasMoved;
    }

    put(): void {
        if (!this.plan || !this.canPut || this.isPlanning || this.phase !== 'asking') return;
        // The button goes away now, and the focus must not leave the dialog with it.
        this.heading.nativeElement.focus();
        this.phase = 'running';
        this.refusal = '';
        const { secrets } = this;
        // Leaving the page does not cancel this request: the server may be at work on it.
        this.configs
            .put(this.config.id, {
                change: this.change,
                expects: this.plan.expects,
                ...(this.purpose === 'go-back' && { files: this.chosen }),
                ...(secrets && { secrets }),
            })
            .subscribe({
                next: (result) => this.finish(result),
                error: (err: unknown) => this.refuse(err),
            });
    }

    tryAgain(): void {
        this.phase = 'asking';
        this.result = null;
        this.look();
    }

    get outcome(): string {
        switch (this.result!.outcome) {
            case 'done':
                if (this.isRunning) {
                    return 'On the server. The server is already running with this version.';
                }
                return this.plan?.isStartConfig
                    ? 'On the server. It counts from the next start.'
                    : withOneEnd(
                          `On the server. It is used when someone switches to ${this.config.title}.`,
                      );
            case 'nothing_to_do':
                return 'The server already has this version. Nothing was changed.';
            case 'not_written':
                return this.someArrived
                    ? 'Only some of the files arrived. The others are as they were before.'
                    : 'It did not arrive. The server still has the version from before.';
            case 'cut_off':
                return 'Only a part of it arrived. Don’t restart the server before this is repaired.';
            case 'replaced':
                return 'Somebody else changed the file on the server at the same time, so yours is not there. The history has both.';
            case 'unknown':
                return 'Nobody can tell yet whether it arrived. The dashboard keeps checking.';
        }
    }

    private get someArrived(): boolean {
        return this.result!.files.some(({ state }) => state === 'on_server');
    }

    get arrived(): boolean {
        return this.result?.outcome === 'done' || this.result?.outcome === 'nothing_to_do';
    }

    get canRestart(): boolean {
        return (
            this.result?.outcome === 'done' &&
            !!this.plan?.isStartConfig &&
            !this.isRunning &&
            this.auth.hasCapability('control_game_server')
        );
    }

    restartNow(): void {
        if (this.restart !== 'offered') return;
        this.restart = 'sending';
        this.restartProblem = '';
        this.gameServer
            .sendPowerSignal('restart')
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe({
                next: () => {
                    this.keepFocus();
                    this.restart = 'sent';
                },
                error: (err: unknown) => {
                    const { code, message } = gameConfigErrorOf(err);
                    this.restart = 'offered';
                    this.restartProblem =
                        code === 'no_answer'
                            ? 'The dashboard did not answer. Check the server’s status before trying again.'
                            : message;
                },
            });
    }

    /** Escape. */
    onCancel(event: Event): void {
        if (this.phase === 'running') event.preventDefault();
    }

    onClose(): void {
        this.planning?.unsubscribe();
        this.closed.emit();
    }

    /** What to ask before the page is left, or null while nothing is on its way. */
    get leavingPrompt(): string | null {
        return this.phase === 'running'
            ? 'The new version is still on its way to the server. Leave anyway?'
            : null;
    }

    /** The server goes on without this page, but nobody would see here how it ended. */
    @HostListener('window:beforeunload', ['$event'])
    onBeforeUnload(event: BeforeUnloadEvent): void {
        if (this.phase === 'running') event.preventDefault();
    }

    private get chosen(): string[] {
        return this.different.filter((file) => this.isChosen(file)).map(({ name }) => name);
    }

    /** What was chosen for the secrets so far. */
    private get secrets(): PutRequest['secrets'] {
        const names = this.secretsToChoose.filter((name) => this.choices[name]);
        return names.length
            ? Object.fromEntries(names.map((name) => [name, this.choices[name]!]))
            : undefined;
    }

    private preview(secrets?: PutRequest['secrets']): Observable<PutPlan> {
        const isPart = this.different.length && this.leftOut.size;
        return this.configs.previewPut(this.config.id, {
            change: this.change,
            ...(isPart && { files: this.chosen }),
            ...(secrets && { secrets }),
        });
    }

    private planForChosen(): Observable<PutPlan> {
        return this.preview().pipe(switchMap((plan) => this.withChoices(plan)));
    }

    /** `plan` was made without any choice, so it names every secret that needs one. */
    private withChoices(plan: PutPlan): Observable<PutPlan> {
        this.askedFor = plan.secretsToChoose;
        const { secrets } = this;
        return secrets ? this.preview(secrets) : of(plan);
    }

    /** What is on the screen stays until the answer is there, and so do its height and the focus. */
    private load(plan: Observable<PutPlan>): void {
        this.planning?.unsubscribe();
        this.problem = '';
        this.planning = plan.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
            next: (answer) => {
                this.keepFocus();
                this.plan = answer;
                this.files = this.different.flatMap((file) =>
                    this.isChosen(file)
                        ? answer.files.filter(({ name }) => name === file.name)
                        : [file],
                );
            },
            error: (err: unknown) => {
                this.keepFocus();
                this.plan = null;
                this.problem = gameConfigErrorOf(err).message;
            },
        });
    }

    private finish(result: PutResult): void {
        for (const { name, state } of result.files) {
            if (state === 'on_server') delete this.known[name];
        }
        this.finished.emit(result);
        // Only then the end is shown. A "Restart now" that comes later would push "Close"
        // away and stand where somebody is about to click.
        this.runsAlready(result).subscribe((isRunning) => {
            this.isRunning = isRunning;
            this.phase = 'finished';
            this.result = result;
        });
    }

    /** Whether a restart would bring nothing. When nobody can tell, it is offered. */
    private runsAlready({ outcome }: PutResult): Observable<boolean> {
        if (outcome !== 'done' || !this.plan?.isStartConfig) return of(false);
        return this.gameServer.getStatus().pipe(
            map(({ config }) => config?.waiting === 'nothing'),
            timeout(LONGEST_LOOK_MS),
            catchError(() => of(false)),
            takeUntilDestroyed(this.destroyRef),
        );
    }

    private refuse(err: unknown): void {
        const { code, message, details } = gameConfigErrorOf(err);
        // It may have gone through, so this is no failure.
        if (code === 'no_answer') {
            return this.finish({ outcome: 'unknown', change: null, files: [] });
        }
        this.phase = 'asking';
        this.refusal = message;
        if (code === 'not_ready' && this.plan && details.problems?.length) {
            this.refusal = '';
            this.plan = { ...this.plan, problems: details.problems };
        }
        if (code === 'choose_secrets') {
            this.askedFor = [...this.askedFor, ...(details.names ?? [])];
        }
        if (code === 'changed_on_server') {
            this.refusal =
                'The server’s version changed in the meantime, so nothing was sent. The list below compares with the new one.';
            this.look();
        }
    }

    /** Most buttons in here are gone once they were pressed. */
    private keepFocus(): void {
        keepFocus(this.dialog.nativeElement, () => this.heading.nativeElement, this.injector);
    }
}
