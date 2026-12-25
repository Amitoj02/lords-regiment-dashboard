import {
    ChangeDetectionStrategy,
    Component,
    DestroyRef,
    ElementRef,
    Input,
    ViewChild,
    inject,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import { ConfigSummary } from '../../../../core/models/game-config.model';
import {
    GameConfigService,
    gameConfigErrorOf,
} from '../../../../core/services/game-config.service';
import { fileNameFor, fileNameProblem } from '../config-words.util';

/** Starts a new config from an existing one and opens the editor on it. */
@Component({
    selector: 'app-config-new-dialog',
    templateUrl: './config-new-dialog.component.html',
    styleUrls: ['./config-new-dialog.component.scss'],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false,
})
export class ConfigNewDialogComponent {
    /** Archived ones too, because their file names are taken as well. */
    @Input({ required: true }) configs!: ConfigSummary[];

    @ViewChild('dialog') private dialog!: ElementRef<HTMLDialogElement>;

    heading = '';
    title = '';
    file = '';
    copyOf = '';
    saving = false;
    problem = '';

    /** Once somebody typed a file name, it no longer follows the title. */
    private ownFileName = false;

    private readonly service = inject(GameConfigService);
    private readonly router = inject(Router);
    private readonly destroyRef = inject(DestroyRef);

    /** `source` is the config to copy, or the one a new config usually starts from. */
    open(heading: string, source: ConfigSummary): void {
        this.heading = heading;
        this.title = '';
        this.file = '';
        this.copyOf = source.id;
        this.problem = '';
        this.ownFileName = false;
        this.dialog.nativeElement.showModal();
    }

    close(): void {
        this.dialog.nativeElement.close();
    }

    /** Escape. While the request runs, it must not hide how that ends. */
    onCancel(event: Event): void {
        if (this.saving) event.preventDefault();
    }

    /** An archived config is offered only when somebody pressed Copy on it. */
    get sources(): ConfigSummary[] {
        return this.configs.filter(({ id, archived }) => !archived || id === this.copyOf);
    }

    get fileProblem(): string {
        return this.file ? fileNameProblem(this.file, this.configs) : '';
    }

    get complete(): boolean {
        return !!this.title.trim() && !!this.file && !this.fileProblem;
    }

    onTitle(title: string): void {
        this.title = title;
        if (!this.ownFileName) this.file = fileNameFor(title);
    }

    onFile(file: string): void {
        this.file = file.trim();
        this.ownFileName = !!this.file;
    }

    create(): void {
        if (!this.complete || this.saving) return;
        this.saving = true;
        this.problem = '';
        this.service
            .create({ title: this.title.trim(), file: this.file, copyOf: this.copyOf })
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe({
                next: ({ id }) => {
                    this.saving = false;
                    this.close();
                    void this.router.navigate(['/app/game-server/configs', id]);
                },
                error: (err: unknown) => {
                    this.saving = false;
                    this.problem = gameConfigErrorOf(err).message;
                },
            });
    }
}
