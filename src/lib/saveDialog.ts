/**
 * 保存对话框入口（VocabWindow 导出 .apkg、阅读器导出等共用）。
 * 验收脚本可替换，避免弹原生系统对话框；默认走 Tauri plugin-dialog 的 save。
 */
import {
  open as openDialog,
  save as saveDialog,
  type OpenDialogOptions,
  type SaveDialogOptions,
} from "@tauri-apps/plugin-dialog";

let saveFile: (options?: SaveDialogOptions) => Promise<string | null> = (options) => saveDialog(options);
let openFile: (options?: OpenDialogOptions) => Promise<string | string[] | null> = (options) => openDialog(options);

export function setSaveFile(fn: ((options?: SaveDialogOptions) => Promise<string | null>) | null): void {
    saveFile = fn ?? ((options) => saveDialog(options));
}

/** 替换打开对话框（验收脚本用；也负责「从 Anki 导入 / 导入 TSV / .apkg」）。 */
export function setOpenFile(
  fn: ((options?: OpenDialogOptions) => Promise<string | string[] | null>) | null,
): void {
  openFile = fn ?? ((options) => openDialog(options));
}

/** 弹保存对话框并返回用户选定的路径（取消为 null）。 */
export function pickSavePath(options?: SaveDialogOptions): Promise<string | null> {
    return saveFile(options);
}

/** 弹打开对话框并返回用户选定的路径（取消为 null 或数组）。 */
export function pickOpenPath(options?: OpenDialogOptions): Promise<string | string[] | null> {
    return openFile(options);
}
