// Linux file modes. No page code, so it can be tested. A mode is one number:
// three bits (read 4, write 2, execute 1) each for owner, group and others,
// with setuid 4000, setgid 2000 and sticky 1000 (octal) in front.

export const SETUID = 0o4000;
export const SETGID = 0o2000;
export const STICKY = 0o1000;
export const WHO = [['owner', 6], ['group', 3], ['others', 0]];

const bits = (mode, shift) => (mode >> shift) & 7;

// 755, or 4755 if a special bit is set.
export const toOctal = (mode) => mode.toString(8).padStart(3, '0');

export function parseOctal(text) {
  const s = text.trim();
  if (!/^[0-7]{3,5}$/.test(s) || parseInt(s, 8) > 0o7777) {
    throw new Error('Octal: enter three or four digits from 0 to 7, such as 755 or 4755.');
  }
  return parseInt(s, 8);
}

// The special bits take the place of x: s or t with execute, S or T without.
const SPECIAL = { owner: [SETUID, 's'], group: [SETGID, 's'], others: [STICKY, 't'] };

export function toSymbolic(mode) {
  return WHO.map(([who, shift]) => {
    const b = bits(mode, shift);
    const [bit, letter] = SPECIAL[who];
    const x = mode & bit ? (b & 1 ? letter : letter.toUpperCase()) : (b & 1 ? 'x' : '-');
    return (b & 4 ? 'r' : '-') + (b & 2 ? 'w' : '-') + x;
  }).join('');
}

// Also accepts the ten characters of "ls -l", which start with the file type,
// and the . or + that some systems add at the end.
export function parseSymbolic(text) {
  const s = text.trim().replace(/[.+@]$/, '').replace(/^[-dlbcps](?=.{9}$)/, '');
  if (!/^[r-][w-][xsS-][r-][w-][xsS-][r-][w-][xtT-]$/.test(s)) {
    throw new Error('Symbolic: enter nine characters, such as rwxr-xr-x.');
  }
  let mode = 0;
  WHO.forEach(([who, shift], i) => {
    const [r, w, x] = s.slice(i * 3, i * 3 + 3);
    mode |= ((r === 'r' ? 4 : 0) | (w === 'w' ? 2 : 0) | (/[xst]/.test(x) ? 1 : 0)) << shift;
    if (/[sStT]/.test(x)) mode |= SPECIAL[who][0];
  });
  return mode;
}

// The same as letters for the command, such as u=rwx,go=rx,-t. On folders,
// chmod keeps setuid and setgid unless they are taken away by name.
export function toLetters(mode, folder = false) {
  const text = WHO.map(([who, shift]) => {
    const b = bits(mode, shift);
    return (b & 4 ? 'r' : '') + (b & 2 ? 'w' : '') + (b & 1 ? 'x' : '') + (who !== 'others' && mode & SPECIAL[who][0] ? 's' : '');
  });
  const groups = [];
  ['u', 'g', 'o'].forEach((letter, i) => {
    const same = groups.find((g) => g.text === text[i]);
    // "s" means something else for owner and group, so those stay apart.
    if (same && !text[i].includes('s')) same.who += letter;
    else groups.push({ who: letter, text: text[i] });
  });
  const off = folder ? (mode & SETUID ? '' : 'u') + (mode & SETGID ? '' : 'g') : '';
  return groups.map((g) => `${g.who}=${g.text}`).join(',') + (off && `,${off}-s`) + (mode & STICKY ? ',+t' : ',-t');
}

// Quotes a name for the shell if it needs it.
export function quote(name) {
  const safe = name.startsWith('-') ? `./${name}` : name; // -x would be an option
  return /^[\w./+:@%,-]+$/.test(safe) ? safe : `'${safe.replaceAll("'", "'\\''")}'`;
}

const FILE = [[4, 'read it'], [2, 'change it'], [1, 'run it as a program']];
const join = (list) => (list.length < 2 ? list.join('') : `${list.slice(0, -1).join(', ')} and ${list.at(-1)}`);

function folderRights(b) {
  if (!(b & 1)) return b & 4 ? 'can see the names inside, but not open anything' : '';
  return `can ${join([b & 4 && 'list what is inside', 'open things in it by name', b & 2 && 'add, rename and delete things in it'].filter(Boolean))}`;
}

// One sentence each for owner, group and others.
export function explain(mode, folder) {
  return WHO.map(([who, shift]) => {
    const b = bits(mode, shift);
    const can = folder ? folderRights(b) : b && `can ${join(FILE.filter(([bit]) => b & bit).map(([, what]) => what))}`;
    return { who, text: can || (folder && b ? 'can do nothing without execute, which means "enter" for folders' : 'has no access') };
  });
}

export function specials(mode, folder) {
  const out = [];
  if (mode & SETUID) {
    out.push(['setuid', folder ? 'Has no effect on folders in Linux.'
      : mode & 0o100 ? 'Whoever runs this program gets the rights of its owner while it runs. passwd works this way.'
        : 'Has no effect while the owner cannot run the file. That is why it shows as a capital S.']);
  }
  if (mode & SETGID) {
    out.push(['setgid', folder ? 'New files in this folder get its group instead of the group of whoever makes them. Useful for shared folders.'
      : mode & 0o010 ? 'Whoever runs this program gets the rights of its group while it runs.'
        : 'Has no effect while the group cannot run the file. That is why it shows as a capital S.']);
  }
  if (mode & STICKY) {
    out.push(['sticky', folder ? 'Only the owner of a file, the owner of the folder or root can delete or rename it. /tmp works this way.'
      : 'Has no effect on files in Linux.']);
  }
  return out;
}

// Returns { level: 'bad' | 'note', text } for everything worth knowing.
export function warnings(mode, folder) {
  const out = [];
  if (mode & 2) {
    if (!folder) {
      out.push({ level: 'bad', text: `World-writable: every user and program on this system can change this file${mode & 0o111 ? ', and it can be run as a program' : ''}.` });
    } else if (!(mode & 1)) {
      out.push({ level: 'note', text: 'Others have write permission, but it has no effect on a folder they cannot enter.' });
    } else if (mode & STICKY) {
      out.push({ level: 'note', text: 'Everyone can add files here, but only delete their own. That is normal for temporary folders such as /tmp, and rarely right elsewhere.' });
    } else {
      out.push({ level: 'bad', text: 'World-writable: every user and program on this system can add, replace and delete files in this folder, including files of others.' });
    }
    if ((mode & 0o777) === 0o777 && !(folder && mode & STICKY)) {
      out.push({ level: 'bad', text: `777 is almost never the right fix. ${folder ? '755 is usual for folders, and 2775 for folders shared by a group' : '644 is usual for files, and 755 for programs'}. If a service has no access, change the owner or group instead.` });
    }
  }
  if (!folder && ((mode & SETUID && mode & 0o100) || (mode & SETGID && mode & 0o010))) {
    out.push(mode & 0o022
      ? { level: 'bad', text: 'A setuid or setgid program that others can change is dangerous.' }
      : { level: 'note', text: 'Use setuid and setgid only on programs made for it. A mistake in one that belongs to root can give anyone full control.' });
  }
  return out;
}

export const COMMON = [
  [0o644, 'Ordinary files', 'file'], [0o600, 'Private files, such as SSH keys', 'file'], [0o640, 'Config files a service reads through its group', 'file'],
  [0o755, 'Programs and folders', null], [0o700, 'Private folders, such as .ssh', 'folder'], [0o2775, 'Folders shared by a group', 'folder'], [0o1777, 'Temporary folders for everyone', 'folder'],
];
