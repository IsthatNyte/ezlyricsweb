export interface StorageQuota {
  readonly usageBytes: number;
  readonly quotaBytes: number;
}

async function getRoot(): Promise<FileSystemDirectoryHandle> {
  if (!navigator.storage || typeof navigator.storage.getDirectory !== "function") {
    throw new Error("OPFS is not supported in this browser");
  }
  return navigator.storage.getDirectory();
}

async function getSubDir(name: string, create: boolean): Promise<FileSystemDirectoryHandle> {
  const root = await getRoot();
  return root.getDirectoryHandle(name, { create });
}

export async function requestPersistentStorage(): Promise<boolean> {
  if (navigator.storage && typeof navigator.storage.persist === "function") {
    try {
      return await navigator.storage.persist();
    } catch {
      return false;
    }
  }
  return false;
}

export async function getStorageQuota(): Promise<StorageQuota> {
  if (navigator.storage && typeof navigator.storage.estimate === "function") {
    try {
      const est = await navigator.storage.estimate();
      return {
        usageBytes: est.usage ?? 0,
        quotaBytes: est.quota ?? 0,
      };
    } catch {
      return { usageBytes: 0, quotaBytes: 0 };
    }
  }
  return { usageBytes: 0, quotaBytes: 0 };
}

export async function writeOpfsFile(dirName: string, fileName: string, data: Blob | string): Promise<void> {
  const dir = await getSubDir(dirName, true);
  const handle = await dir.getFileHandle(fileName, { create: true });
  const writable = await handle.createWritable();
  try {
    await writable.write(data);
  } finally {
    await writable.close();
  }
}

export async function readOpfsFile(dirName: string, fileName: string): Promise<File | null> {
  try {
    const dir = await getSubDir(dirName, false);
    const handle = await dir.getFileHandle(fileName, { create: false });
    return await handle.getFile();
  } catch {
    return null;
  }
}

export async function readOpfsText(dirName: string, fileName: string): Promise<string | null> {
  const file = await readOpfsFile(dirName, fileName);
  if (!file) return null;
  return file.text();
}

export async function deleteOpfsFile(dirName: string, fileName: string): Promise<void> {
  try {
    const dir = await getSubDir(dirName, false);
    await dir.removeEntry(fileName);
  } catch {
    // Ignore missing entry
  }
}

export async function clearOpfsDir(dirName: string): Promise<void> {
  try {
    const root = await getRoot();
    await root.removeEntry(dirName, { recursive: true });
  } catch {
    // Ignore missing dir
  }
}
