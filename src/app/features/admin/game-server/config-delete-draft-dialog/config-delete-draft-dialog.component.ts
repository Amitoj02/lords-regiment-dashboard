import {
    ChangeDetectionStrategy,
    ChangeDetectorRef,
    Component,
    DestroyRef,
    ElementRef,
    EventEmitter,
    Injector,
    Output,
    ViewChild,
    inject,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ConfigSummary, GameConfigErrorDetails } from '../../../../core/models/game-config.model';
import {
    GameConfigService,
    gameConfigErrorOf,
} from '../../../../core/services/game-config.service';
import { ToastService } from '../../../../core/services/toast.service';
import { keepFocus } from '../../../../shared/utils/keep-focus';
import { whenOf } from '../config-dates.util';
import { draftLineOf, withOneEnd } from '../config-words.util';

/** Asks before it deletes a draft, which can be the work of somebody else. */
@Component({
    selector: 'app-config-delete-draft-dialog',
    templateUrl: './config-delete-draft-dialog.component.html',
    styleUrls: ['./config-delete-draft-dialog.component.scss'],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false,
})
export class ConfigDeleteDraftDialogComponent {
    /** The draft that the page shows is not the open one anymore. */
    @Output() readonly outdated = new EventEmitter<void>();
    @Output() readonly closed = new EventEmitter<void>();

    @ViewChild('dialog', { static: true }) private dialog!: ElementRef<HTMLDialogElement>;

    config: ConfigSummary | null = null;
    deleting = false;
    problem = '';
    /** What somebody else did with the draft in the meantime. Then there is nothing left to ask. */
    tooLate = '';

    private readonly configs = inject(GameConfigService);
    private readonly toast = inject(ToastService);
    private readonly changeDetector = inject(ChangeDetectorRef);
    private readonly destroyRef = inject(DestroyRef);
    private readonly injector = inject(Injector);

    open(config: ConfigSummary): void {
        this.config = config;
        this.problem = '';
        this.tooLate = '';
        // The dialog gives the focus to its first button, so that has to be there already.
        this.changeDetector.detectChanges();
        this.dialog.nativeElement.showModal();
    }

    close(): void {
        this.dialog.nativeElement.close();
    }

    /** Escape. While the request runs, it must not hide how that ends. */
    onCancel(event: Event): void {
        if (this.deleting) event.preventDefault();
    }

    get draftLine(): string {
        return this.config ? withOneEnd(`${draftLineOf(this.config)}.`) : '';
    }

    delete(): void {
        const { config } = this;
        if (!config?.draft || this.deleting) return;
        this.deleting = true;
        this.problem = '';
        this.configs
            .deleteDraft(config.id, config.draft.change)
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe({
                next: () => {
                    this.deleting = false;
                    this.close();
                    this.toast.success(
                        `The draft of ${config.title} is deleted. Nothing on the server changed.`,
                    );
                    this.outdated.emit();
                },
                error: (err: unknown) => {
                    const { code, message, details } = gameConfigErrorOf(err);
                    this.deleting = false;
                    if (code !== 'newer_draft') {
                        this.problem = message;
                        return;
                    }
                    const dialog = this.dialog.nativeElement;
                    keepFocus(dialog, () => dialog.querySelector('button'), this.injector);
                    this.tooLate = tooLateLineOf(details);
                    this.outdated.emit();
                },
            });
    }
}

function tooLateLineOf({ savedAt, savedBy }: GameConfigErrorDetails): string {
    return savedAt
        ? `${savedBy ?? 'Somebody'} saved a newer draft ${whenOf(savedAt)}. Nothing was deleted.`
        : 'This draft is not open anymore. Somebody put it on the server or deleted it.';
}
