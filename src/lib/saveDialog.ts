/**
 * 保存对话框入口（VocabWindow 导出 .apkg、阅读器导出等共用）。
 * 验收脚本可替换，避免弹原生系统对话框；默认走 Tauri plugin-dialog 的 save。
 */
import { save as saveDialog, type SaveDialogOptions } from "@tauri-apps/plugin-dialog";

let saveFile: (options?: SaveDialogOptions) => Promise<string | null> = (options) => saveDialog(options);

export function setSaveFile(fn: ((options?: SaveDialogOptions) => Promise<string | null>) | null): void {
  saveFile = fn ?? ((options) => saveDialog(options));
}

/** 弹保存对话框并返回用户选定的路径（取消为 null）。 */
export function pickSavePath(options?: SaveDialogOptions): Promise<string | null> {
  return saveFile(options);
}
