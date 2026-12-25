import {
    ChangeDetectionStrategy,
    Component,
    DestroyRef,
    ElementRef,
    EventEmitter,
    Output,
    ViewChild,
    inject,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ConfigSummary } from '../../../../core/models/game-config.model';
import {
    GameConfigService,
    gameConfigErrorOf,
} from '../../../../core/services/game-config.service';

/** Changes what people call a config. Its file keeps its name. */
@Component({
    selector: 'app-config-rename-dialog',
    templateUrl: './config-rename-dialog.component.html',
    styleUrls: ['./config-rename-dialog.component.scss'],
    changeDetection: ChangeDetectionStrategy.Eager,
    standalone: false,
})
export class ConfigRenameDialogComponent {
    @Output() readonly renamed = new EventEmitter<void>();

    @ViewChild('dialog') private dialog!: ElementRef<HTMLDialogElement>;

    config: ConfigSummary | null = null;
    title = '';
    saving = false;
    problem = '';

    private readonly configs = inject(GameConfigService);
    private readonly destroyRef = inject(DestroyRef);

    open(config: ConfigSummary): void {
        this.config = config;
        this.title = config.title;
        this.problem = '';
        this.dialog.nativeElement.showModal();
    }

    close(): void {
        this.dialog.nativeElement.close();
    }

    /** Escape. While the request runs, it must not hide how that ends. */
    onCancel(event: Event): void {
        if (this.saving) event.preventDefault();
    }

    rename(): void {
        const title = this.title.trim();
        if (!this.config || !title || this.saving) return;
        this.saving = true;
        this.problem = '';
        this.configs
            .update(this.config.id, { title })
            .pipe(takeUntilDestroyed(this.destroyRef))
            .subscribe({
                next: () => {
                    this.saving = false;
                    this.close();
                    this.renamed.emit();
                },
                error: (err: unknown) => {
                    this.saving = false;
                    this.problem = gameConfigErrorOf(err).message;
                },
            });
    }
}
