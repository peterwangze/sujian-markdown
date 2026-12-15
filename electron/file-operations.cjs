const fs = require('node:fs/promises');
const path = require('node:path');
const { shell } = require('electron');
const { documentExtension, pathKey, serialized } = require('./documents.cjs');

function validateName(name) {
  if (typeof name !== 'string' || !name.trim() || name === '.' || name === '..' || /[<>:"/\\|?*\x00-\x1f]/.test(name)) {
    throw new Error('请输入有效的文件或文件夹名称。');
  }
  return name;
}

async function exists(filePath) {
  return Boolean(await fs.lstat(filePath).catch((error) => {
    if (error.code !== 'ENOENT') throw error;
    return null;
  }));
}

async function targetFolder(source, folder) {
  if (typeof folder !== 'string' || !path.isAbsolute(folder)) throw new Error('请在文件树中选择目标文件夹。');
  const target = path.resolve(folder);
  if (!(await fs.stat(target).catch(() => null))?.isDirectory()) throw new Error('目标文件夹不存在或无法访问。');
  if ((await fs.lstat(source)).isDirectory()) {
    const relative = path.relative(await fs.realpath(source), await fs.realpath(target));
    if (!relative || (!path.isAbsolute(relative) && relative !== '..' && !relative.startsWith('..' + path.sep))) {
      throw new Error('不能把文件夹放到自身或其子文件夹中。');
    }
  }
  return target;
}

function createFileOperations(knownDocuments) {
  const undo = [];

  function relocate(from, to, track = true) {
    return serialized(to, async () => {
      if (from === to) return to;
      if (pathKey(from) !== pathKey(to) && await exists(to)) throw new Error('目标位置已有同名文件或文件夹，请先重命名或选择其他位置。');
      try {
        await fs.rename(from, to);
      } catch (error) {
        if (error.code === 'EXDEV') throw new Error('无法直接跨磁盘移动，请在文件树复制后粘贴。');
        throw error;
      }
      const oldKey = pathKey(from);
      for (const [key, value] of [...knownDocuments]) {
        if (key !== oldKey && !key.startsWith(oldKey + path.sep)) continue;
        knownDocuments.delete(key);
        knownDocuments.set(pathKey(to) + key.slice(oldKey.length), value);
      }
      if (track) undo.push({ kind: 'move', from, to });
      return to;
    });
  }

  return {
    renamePath(filePath, name) {
      const from = path.resolve(filePath);
      return relocate(from, path.join(path.dirname(from), validateName(name)));
    },
    async movePath(filePath, destinationFolder) {
      const from = path.resolve(filePath);
      const folder = await targetFolder(from, destinationFolder);
      if (pathKey(folder) === pathKey(path.dirname(from))) return from;
      return relocate(from, path.join(folder, path.basename(from)));
    },
    duplicatePath(filePath, destinationFolder) {
      const source = path.resolve(filePath);
      return serialized(source, async () => {
        const folder = await targetFolder(source, destinationFolder);
        const stat = await fs.lstat(source);
        if (!stat.isFile() && !stat.isDirectory()) throw new Error('无法复制此类型的路径。');
        const parsed = path.parse(source);
        const stem = stat.isDirectory() ? parsed.base : parsed.name;
        const extension = stat.isDirectory() ? '' : parsed.ext;
        let number = pathKey(folder) === pathKey(parsed.dir) ? 1 : 0;
        for (;;) {
          const suffix = !number ? '' : number === 1 ? ' - 副本' : ' - 副本 ' + number;
          const destination = path.join(folder, stem + suffix + extension);
          try {
            // Reserve a fresh directory. fs.cp alone would merge into an
            // existing folder, making undo trash unrelated files.
            if (stat.isDirectory()) await fs.mkdir(destination);
            else await fs.copyFile(source, destination, fs.constants.COPYFILE_EXCL);
          } catch (error) {
            if (!['EEXIST', 'EISDIR'].includes(error.code)) throw error;
            number += 1;
            continue;
          }
          if (stat.isDirectory()) {
            for (const entry of await fs.readdir(source)) {
              await fs.cp(path.join(source, entry), path.join(destination, entry),
                { recursive: true, errorOnExist: true, force: false });
            }
          }
          undo.push({ kind: 'copy', to: destination });
          return destination;
        }
      });
    },
    async createDirectory(parent, name) {
      const directory = path.join(path.resolve(parent), validateName(name));
      await fs.mkdir(directory);
      return directory;
    },
    async createFile(parent, name) {
      const base = validateName(typeof name === 'string' ? name.trim() : name);
      const filename = documentExtension.test(base) ? base : `${base}.md`;
      if (/^(?:con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(filename)) {
        throw new Error('请输入有效的文件名称。');
      }
      const destination = path.join(path.resolve(parent), filename);
      try {
        await fs.writeFile(destination, '', { flag: 'wx' });
      } catch (error) {
        if (error.code === 'EEXIST' || error.code === 'EISDIR') throw new Error('此文件夹中已有同名文件或文件夹。');
        throw error;
      }
      return destination;
    },
    async trashPath(filePath) {
      await shell.trashItem(path.resolve(filePath));
      return true;
    },
    async undoFileOperation() {
      const operation = undo.at(-1);
      if (!operation) return null;
      if (operation.kind === 'move') await relocate(operation.to, operation.from, false);
      else await shell.trashItem(operation.to);
      undo.pop();
      return operation;
    },
  };
}

module.exports = { createFileOperations };
