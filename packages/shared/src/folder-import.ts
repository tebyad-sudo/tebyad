/**
 * Planning for "upload a whole folder" in the content panel: the browser gives a
 * flat list of relative paths, these pure functions turn it into categories +
 * Word files, or into a numbered list of videos with their pictures.
 */

/** "a/b/c.docx" → ["a", "b", "c.docx"]; Windows separators are accepted. */
const parts = (path: string) => path.split(/[\\/]+/).filter(Boolean);
/** Office lock files (~$x.docx) and dot files are never content. */
const isJunk = (name: string) => name.startsWith('~$') || name.startsWith('.');
const extOf = (name: string) => (/\.([a-z0-9]+)$/i.exec(name)?.[1] ?? '').toLowerCase();

/** What the bulk article endpoint accepts. */
const ARTICLE_EXT = new Set(['docx', 'png', 'jpg', 'jpeg', 'gif', 'webp']);

export interface WordFolderGroup {
  /** Category titles from the chosen folder's children down; empty = the chosen category itself. */
  categoryPath: string[];
  /** Indexes into the given list. */
  files: number[];
}
export interface WordFolderPlan {
  groups: WordFolderGroup[];
  /** Files that are neither .docx nor a picture (pdf copies, desktop.ini…). */
  ignored: number[];
}

/**
 * Folders become categories; every Word file and every picture (algorithm, approach chart)
 * is one article. A folder whose only content is one Word file is just a
 * wrapper around that article («دارو/نمونه/نمونه.docx»), so the file goes to the
 * parent category; a folder with several files, or with subfolders, stays a category.
 * The first path part is the folder the admin picked and is not a category.
 */
export function planWordFolder(paths: string[]): WordFolderPlan {
  const ignored: number[] = [];
  const docs: { index: number; dir: string[] }[] = [];
  paths.forEach((path, index) => {
    const p = parts(path);
    const name = p.pop() ?? '';
    if (isJunk(name) || !ARTICLE_EXT.has(extOf(name))) ignored.push(index);
    else docs.push({ index, dir: p.slice(1) });
  });

  const key = (dir: string[]) => dir.join('/');
  const docsUnder = new Map<string, number>();
  for (const d of docs) for (let n = 1; n <= d.dir.length; n++) docsUnder.set(key(d.dir.slice(0, n)), (docsUnder.get(key(d.dir.slice(0, n))) ?? 0) + 1);

  const groups = new Map<string, WordFolderGroup>();
  for (const d of docs) {
    // The top level under the picked folder is always kept: it is a section, even with one file so far.
    const dir = d.dir.length > 1 && docsUnder.get(key(d.dir)) === 1 ? d.dir.slice(0, -1) : d.dir;
    const g = groups.get(key(dir)) ?? { categoryPath: dir, files: [] };
    g.files.push(d.index);
    groups.set(key(dir), g);
  }
  return { groups: [...groups.values()], ignored };
}

/** Category slugs are ASCII; Persian titles get a stable code from the whole path. */
export function categorySlug(path: string[]): string {
  const title = path[path.length - 1] ?? '';
  const ascii = title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/, '');
  // FNV-1a over the path keeps same-named folders under different parents apart.
  let h = 0x811c9dc5;
  for (const ch of path.join('/')) h = Math.imul(h ^ ch.codePointAt(0)!, 0x01000193) >>> 0;
  return `${ascii || 'cat'}-${h.toString(36)}`;
}

const VIDEO_EXT = new Set(['mp4', 'mkv', 'mov', 'webm', 'avi']);
const IMAGE_EXT = new Set(['png', 'jpg', 'jpeg', 'webp', 'gif']);

export interface VideoFolderItem {
  video: number;
  /** Picture with the same number (or the same name), if any. */
  poster: number | null;
  title: string;
  /** Leading number of the file name, null when it has none. */
  order: number | null;
}
export interface VideoFolderPlan {
  videos: VideoFolderItem[];
  /** Pictures that match no video, and files that are neither. */
  ignored: number[];
}

/**
 * "03Some Topic.mp4" + "03Some-topic.png" → third episode «Some Topic» with its picture.
 * Pairs by leading number when exactly one picture has it, otherwise by name.
 */
export function planVideoFolder(paths: string[]): VideoFolderPlan {
  const read = (path: string) => {
    const name = parts(path).pop() ?? '';
    const base = name.replace(/\.[a-z0-9]+$/i, '').normalize('NFC');
    const m = /^\s*(\d{1,4})(?!\d)[\s._-]*(.*)$/su.exec(base);
    const rest = m?.[2]?.trim() ? m[2].trim() : base.trim();
    return { ext: isJunk(name) ? '' : extOf(name), order: m ? Number(m[1]) : null, title: rest, match: rest.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '') };
  };
  const all = paths.map((p, index) => ({ index, ...read(p) }));
  const images = all.filter((f) => IMAGE_EXT.has(f.ext));
  const used = new Set<number>();
  const claim = (candidates: typeof images) => {
    const free = candidates.filter((c) => !used.has(c.index));
    if (free.length !== 1) return null;
    used.add(free[0]!.index);
    return free[0]!.index;
  };
  const videos = all
    .filter((f) => VIDEO_EXT.has(f.ext))
    .sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity) || a.title.localeCompare(b.title, 'en', { numeric: true }) || a.index - b.index);
  const sameNumber = (n: number) => videos.filter((v) => v.order === n).length;
  const items = videos.map((v) => ({
    video: v.index,
    poster: claim(images.filter((i) => i.order === v.order && i.match === v.match)),
    title: v.title.replace(/_/g, ' ').replace(/\s+/g, ' ').slice(0, 200),
    order: v.order,
  }));
  for (const item of items) {
    if (item.poster !== null || item.order === null || sameNumber(item.order) !== 1) continue;
    item.poster = claim(images.filter((i) => i.order === item.order));
  }
  const taken = new Set([...videos.map((v) => v.index), ...used]);
  return { videos: items, ignored: all.filter((f) => !taken.has(f.index)).map((f) => f.index) };
}
