import { useState } from 'react';
import { CheckIcon, LogOutIcon, XIcon } from 'lucide-react';
import { ChatGroup, GroupResult } from '../../context/SocketContext';
import { StaffMember } from '../../services/api';
import { toastError } from '../../lib/toast';
import { confirm as confirmDialog } from '../../lib/confirm';

export const GROUP_NAME_MAX = 40;

const fieldCls =
  'w-full px-2.5 py-1.5 text-sm bg-white dark:bg-gray-700 border border-gray-200 dark:border-gray-600 rounded-md outline-none focus:border-blue-500 text-gray-800 dark:text-gray-200 placeholder-gray-400';
const primaryBtn =
  'px-3 py-1.5 text-xs font-medium rounded-md bg-blue-600 hover:bg-blue-700 disabled:opacity-40 text-white transition-colors';
const ghostBtn =
  'px-3 py-1.5 text-xs font-medium rounded-md text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 transition-colors';

const nameOf = (p: { fname: string; lname: string }) => `${p.fname} ${p.lname}`;

function PersonPicker({ staff, selected, onToggle }: { staff: StaffMember[]; selected: Set<string>; onToggle: (id: string) => void }) {
  const [filter, setFilter] = useState('');
  const q = filter.trim().toLowerCase();
  const shown = q ? staff.filter(s => nameOf(s).toLowerCase().includes(q)) : staff;
  return (
    <div className="flex flex-col min-h-0 flex-1">
      <input
        className={`${fieldCls} mb-2`}
        placeholder="Find a colleague…"
        aria-label="Find a colleague"
        value={filter}
        onChange={e => setFilter(e.target.value)}
      />
      <ul className="flex-1 min-h-0 overflow-y-auto scrollbar-hide space-y-0.5">
        {shown.length === 0 && <li className="text-xs text-gray-500 dark:text-gray-400 py-3 text-center">No one to add.</li>}
        {shown.map(s => {
          const on = selected.has(s._id);
          return (
            <li key={s._id}>
              <button
                type="button"
                role="checkbox"
                aria-checked={on}
                onClick={() => onToggle(s._id)}
                className={`w-full flex items-center gap-2 px-2 py-1.5 rounded-md text-sm text-left transition-colors ${
                  on ? 'bg-blue-50 dark:bg-blue-900/30 text-blue-700 dark:text-blue-300' : 'text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700'
                }`}
              >
                <span className={`w-4 h-4 rounded border flex items-center justify-center shrink-0 ${on ? 'bg-blue-600 border-blue-600 text-white' : 'border-gray-300 dark:border-gray-500'}`}>
                  {on && <CheckIcon className="w-3 h-3" />}
                </span>
                <span className="truncate">{nameOf(s)}</span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

export function NewGroupForm({
  staff, onCreate, onCancel,
}: {
  staff: StaffMember[];
  onCreate: (name: string, memberIds: string[]) => Promise<GroupResult>;
  onCancel: () => void;
}) {
  const [name, setName] = useState('');
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);

  const toggle = (id: string) =>
    setPicked(prev => { const next = new Set(prev); next.has(id) ? next.delete(id) : next.add(id); return next; });

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    const res = await onCreate(name, [...picked]);
    setBusy(false);
    if (!res.ok) toastError(res.error);
  };

  return (
    <form onSubmit={submit} className="flex-1 flex flex-col min-h-0 p-3 gap-3">
      <div>
        <label htmlFor="group-name" className="block text-xs font-semibold text-gray-600 dark:text-gray-300 mb-1">Group name</label>
        <input
          id="group-name"
          className={fieldCls}
          placeholder="e.g. Front Desk"
          value={name}
          maxLength={GROUP_NAME_MAX}
          onChange={e => setName(e.target.value)}
          autoFocus
        />
      </div>
      <div className="flex flex-col min-h-0 flex-1">
        <p className="text-xs font-semibold text-gray-600 dark:text-gray-300 mb-1">
          Members <span className="font-normal text-gray-500 dark:text-gray-400">({picked.size} picked, you are added automatically)</span>
        </p>
        <PersonPicker staff={staff} selected={picked} onToggle={toggle} />
      </div>
      <div className="flex justify-end gap-2 shrink-0">
        <button type="button" onClick={onCancel} className={ghostBtn}>Cancel</button>
        <button type="submit" disabled={busy || !name.trim() || picked.size === 0} className={primaryBtn}>
          {busy ? 'Creating…' : 'Create group'}
        </button>
      </div>
    </form>
  );
}

export function GroupDetails({
  group, staff, myId, onUpdate, onLeave, onClose,
}: {
  group: ChatGroup;
  staff: StaffMember[];
  myId: string;
  onUpdate: (changes: { name?: string; addIds?: string[]; removeIds?: string[] }) => Promise<GroupResult>;
  onLeave: () => Promise<GroupResult>;
  onClose: () => void;
}) {
  const isOwner = group.createdBy === myId;
  const [name, setName] = useState(group.name);
  const [adding, setAdding] = useState<Set<string>>(new Set());
  const memberIds = new Set(group.members.map(m => m._id));
  const candidates = staff.filter(s => !memberIds.has(s._id));

  const run = async (promise: Promise<GroupResult>) => {
    const res = await promise;
    if (!res.ok) toastError(res.error);
    return res;
  };

  const rename = () => name.trim() && name.trim() !== group.name && run(onUpdate({ name }));
  const addPicked = async () => {
    const res = await run(onUpdate({ addIds: [...adding] }));
    if (res.ok) setAdding(new Set());
  };
  const leave = async () => {
    const ok = await confirmDialog('You will stop receiving its messages. Someone in the group can add you back.', {
      title: `Leave ${group.name}?`,
      confirmLabel: 'Leave group',
    });
    if (ok) await run(onLeave());
  };

  return (
    <div className="flex-1 flex flex-col min-h-0 p-3 gap-3 overflow-y-auto scrollbar-hide">
      <div className="flex items-center justify-between">
        <p className="text-xs font-semibold text-gray-600 dark:text-gray-300">Group details</p>
        <button onClick={onClose} className={ghostBtn} aria-label="Back to the conversation">Back</button>
      </div>

      {isOwner ? (
        <form onSubmit={e => { e.preventDefault(); rename(); }} className="flex gap-2">
          <input className={fieldCls} aria-label="Group name" value={name} maxLength={GROUP_NAME_MAX} onChange={e => setName(e.target.value)} />
          <button type="submit" disabled={!name.trim() || name.trim() === group.name} className={primaryBtn}>Rename</button>
        </form>
      ) : (
        <p className="text-sm font-semibold text-gray-800 dark:text-gray-100">{group.name}</p>
      )}

      <div>
        <p className="text-xs font-semibold text-gray-600 dark:text-gray-300 mb-1">{group.members.length} members</p>
        <ul className="space-y-0.5">
          {group.members.map(m => (
            <li key={m._id} className="flex items-center gap-2 px-2 py-1 text-sm text-gray-700 dark:text-gray-300 rounded-md">
              <span className="truncate flex-1">{nameOf(m)}{m._id === myId && <span className="text-gray-500 dark:text-gray-400"> (you)</span>}</span>
              {m._id === group.createdBy && <span className="text-[10px] uppercase tracking-wide text-blue-600 dark:text-blue-300 font-semibold">Owner</span>}
              {isOwner && m._id !== myId && (
                <button
                  onClick={() => run(onUpdate({ removeIds: [m._id] }))}
                  className="p-0.5 rounded text-gray-500 dark:text-gray-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-900/20"
                  aria-label={`Remove ${nameOf(m)}`}
                  title="Remove from group"
                >
                  <XIcon className="w-3.5 h-3.5" />
                </button>
              )}
            </li>
          ))}
        </ul>
      </div>

      {isOwner && candidates.length > 0 && (
        <div className="flex flex-col gap-2">
          <p className="text-xs font-semibold text-gray-600 dark:text-gray-300">Add people</p>
          <div className="h-32 flex flex-col">
            <PersonPicker
              staff={candidates}
              selected={adding}
              onToggle={id => setAdding(prev => { const next = new Set(prev); next.has(id) ? next.delete(id) : next.add(id); return next; })}
            />
          </div>
          <button onClick={addPicked} disabled={adding.size === 0} className={`${primaryBtn} self-start`}>
            Add {adding.size > 0 ? adding.size : ''} {adding.size === 1 ? 'person' : 'people'}
          </button>
        </div>
      )}

      <button onClick={leave} className="mt-auto self-start inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-900/20 transition-colors">
        <LogOutIcon className="w-3.5 h-3.5" /> Leave group
      </button>
    </div>
  );
}
