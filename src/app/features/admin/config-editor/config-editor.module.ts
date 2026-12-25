import { NgModule } from '@angular/core';
import { RouterModule, Routes } from '@angular/router';
import { SharedModule } from '../../../shared/shared.module';
import { unsavedChangesGuard } from '../settings/unsaved-changes.guard';
import { EditorPageComponent } from './editor-page/editor-page.component';
import { HistoryPageComponent } from './history-page/history-page.component';
import { PutDialogComponent } from './put-dialog/put-dialog.component';

/**
 * Editing one config of the game server and its history. A module of its own, so
 * that the rest of the staff console does not load it.
 */
const routes: Routes = [
    {
        path: ':id',
        component: EditorPageComponent,
        canDeactivate: [unsavedChangesGuard],
        title: 'Config Editor',
    },
    {
        path: ':id/history',
        component: HistoryPageComponent,
        canDeactivate: [unsavedChangesGuard],
        title: 'Config History',
    },
];

@NgModule({
    declarations: [EditorPageComponent, HistoryPageComponent, PutDialogComponent],
    imports: [SharedModule, RouterModule.forChild(routes)],
})
export class ConfigEditorModule {}
