/**
 * A folder read from a drop, shaped like one directory picked with
 * `<input type="file" webkitdirectory>`: every `File` carries a
 * `webkitRelativePath` rooted at the folder name.
 */
export interface DroppedFolder {
  name: string;
  files: File[];
}

export interface DropReadFailure {
  /** Path relative to the drop root, e.g. `Music/Live/2024`. */
  path: string;
  reason: string;
}

export interface DirectoryDrop {
  folders: DroppedFolder[];
  /** Plain files were dropped; only folders can become music directories. */
  rejectedFiles: string[];
  failures: DropReadFailure[];
  /** Folders that produced no readable files. */
  emptyFolders: string[];
  /** Dropped items that exposed no file system entry. */
  unresolved: number;
}

/**
 * Enumerates the folders contained in a drop.
 *
 * KEM exposes no absolute paths to the renderer and Electron 46 removed
 * `File.path`, so entries come from the FileSystem Entry API that Chromium
 * attaches to dropped items. Each file is rewritten with a
 * `webkitRelativePath`, which is exactly the input the existing directory
 * importer already validates, de-duplicates and stores. No KEM or preload
 * capability is required.
 *
 * `DataTransfer` is only valid during the `drop` event, so every item is
 * resolved before the first `await`.
 */
export async function collectDroppedFolders(transfer: DataTransfer): Promise<DirectoryDrop> {
  const entries: FileSystemEntry[] = [];
  let unresolved = 0;

  for (const item of Array.from(transfer.items ?? [])) {
    if (item.kind !== 'file') continue;
    const entry = item.webkitGetAsEntry?.() ?? null;
    if (entry) entries.push(entry);
    else unresolved += 1;
  }

  const folders: DroppedFolder[] = [];
  const rejectedFiles: string[] = [];
  const failures: DropReadFailure[] = [];
  const emptyFolders: string[] = [];

  for (const entry of entries) {
    if (entry.isDirectory) {
      const folder: DroppedFolder = { name: entry.name, files: [] };
      const failuresBefore = failures.length;
      try {
        await readDirectory(entry as FileSystemDirectoryEntry, entry.name, folder.files, failures);
      } catch (error) {
        failures.push({ path: entry.name, reason: describeDropError(error) });
      }
      if (folder.files.length) folders.push(folder);
      else if (failures.length === failuresBefore) emptyFolders.push(folder.name);
      continue;
    }
    if (entry.isFile) rejectedFiles.push(entry.name);
    else unresolved += 1;
  }

  return { folders, rejectedFiles, failures, emptyFolders, unresolved };
}

async function readDirectory(
  directory: FileSystemDirectoryEntry,
  path: string,
  files: File[],
  failures: DropReadFailure[],
): Promise<void> {
  const entries = await readEntries(directory);
  for (const entry of entries) {
    const childPath = `${path}/${entry.name}`;
    if (entry.isDirectory) {
      try {
        await readDirectory(entry as FileSystemDirectoryEntry, childPath, files, failures);
      } catch (error) {
        failures.push({ path: childPath, reason: describeDropError(error) });
      }
      continue;
    }
    if (!entry.isFile) continue;
    try {
      files.push(await withRelativePath(entry as FileSystemFileEntry, childPath));
    } catch (error) {
      failures.push({ path: childPath, reason: describeDropError(error) });
    }
  }
}

/** Chromium returns directory entries in batches and needs repeated reads. */
function readEntries(directory: FileSystemDirectoryEntry): Promise<FileSystemEntry[]> {
  return new Promise((resolve, reject) => {
    const reader = directory.createReader();
    const collected: FileSystemEntry[] = [];
    const next = () => {
      reader.readEntries((batch) => {
        if (!batch.length) {
          resolve(collected);
          return;
        }
        collected.push(...batch);
        next();
      }, reject);
    };
    next();
  });
}

async function withRelativePath(entry: FileSystemFileEntry, path: string): Promise<File> {
  const file = await new Promise<File>((resolve, reject) => entry.file(resolve, reject));
  try {
    Object.defineProperty(file, 'webkitRelativePath', { value: path, configurable: true });
    if (file.webkitRelativePath === path) return file;
  } catch {
    // Fall through: rebuild the File when the instance rejects the property.
  }
  const copy = new File([file], file.name, { type: file.type, lastModified: file.lastModified });
  Object.defineProperty(copy, 'webkitRelativePath', { value: path, configurable: true });
  return copy;
}

function describeDropError(error: unknown): string {
  const name =
    typeof error === 'object' && error !== null && 'name' in error
      ? String((error as { name: unknown }).name)
      : '';
  if (name === 'NotFoundError') return '目录不存在或已被移动';
  if (name === 'NotAllowedError' || name === 'SecurityError') return '没有访问权限';
  if (error instanceof Error && error.message) return error.message;
  if (typeof error === 'string' && error) return error;
  return '无法读取';
}
