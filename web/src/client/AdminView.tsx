import { useMutation } from "@tanstack/react-query";
import { type FormEvent, type ReactNode, useState } from "react";
import type { AdminData, AdminUser, RosterProfile } from "../shared/types.ts";
import { adminAct, explain, queryClient, useAdmin, useMe } from "./api.ts";
import { Glyph } from "./icons.tsx";
import { t } from "./lang.ts";
import { UpdatesView } from "./UpdatesView.tsx";
import { Action, Bones, Choice, Confirm, formatDay, Notice, Problem, SearchField, Sheet, toast } from "./ui.tsx";

/** The name in game, or the one of the launcher until there is a character */
export const profileName = (profile: RosterProfile | null) => profile?.nickname ?? profile?.name ?? t("Profilo sconosciuto", "Unknown profile");
export const profileNote = (profile: RosterProfile) =>
  [profile.level !== null ? t(`Livello ${profile.level}`, `Level ${profile.level}`) : t("Personaggio da creare", "No character yet"), profile.edition].join(" · ");

export function useAdminAct<T extends keyof typeof adminAct>(name: T) {
  return useMutation({
    mutationFn: (body: Parameters<(typeof adminAct)[T]>[0]) => (adminAct[name] as (body: unknown) => Promise<unknown>)(body),
    onSettled: () => Promise.all(["admin", "me", "profiles", "newcomers", "updates"].map((key) => queryClient.invalidateQueries({ queryKey: [key] }))),
  });
}

/** Gives a profile to somebody else, with a way back */
function useAssign(users: AdminUser[]) {
  const assign = useAdminAct("assign");
  const give = (profileId: string, name: string, userId: string | null, before: string | null, canUndo = true) =>
    assign.mutate({ profileId, userId }, {
      onSuccess: () => {
        const owner = users.find((user) => user.id === userId);
        toast(owner ? t(`${name} ora è di ${owner.name}`, `${name} now belongs to ${owner.name}`) : t(`${name} è scollegato`, `${name} is unlinked`), {
          action: !canUndo ? undefined : { label: t("Annulla", "Undo"), run: () => assign.mutate({ profileId, userId: before }, { onError: (error) => toast(explain(error), { tone: "bad" }) }) },
        });
      },
      onError: (error) => toast(explain(error), { tone: "bad" }),
    });
  return { give, isPending: assign.isPending };
}

function Profiles({ data, search }: { data: AdminData; search: string }) {
  const { give, isPending } = useAssign(data.users);
  if (!data.profiles) return <Notice tone="bad">{explain(null, "spt_offline")}</Notice>;
  if (!data.profiles.length) return <Notice>{t("Sul server non c'è ancora nessun profilo. Creane uno nel launcher: compare qui da solo.", "There are no profiles on this server yet. Make one in the launcher: it shows up here by itself.")}</Notice>;
  const rows = data.profiles
    .map((profile) => ({ profile, owner: data.users.find((user) => user.profileIds.includes(profile.id)) }))
    .filter(({ profile, owner }) => `${profile.name} ${profile.nickname ?? ""} ${owner?.name ?? ""}`.toLowerCase().includes(search))
    // Those of nobody are the ones to look after
    .sort((a, b) => Number(!!a.owner) - Number(!!b.owner) || profileName(a.profile).localeCompare(profileName(b.profile)));
  if (!rows.length) return <Notice icon="search">{t("Nessun profilo con questo nome.", "No profile with this name.")}</Notice>;
  return (
    <ul className="divide-y divide-line border-y border-line">
      {rows.map(({ profile, owner }) => (
        <li key={profile.id} className="grid items-center gap-x-4 gap-y-2 px-2 py-3 sm:grid-cols-[minmax(0,1fr)_16rem]">
          <span className="min-w-0">
            <span className="block truncate font-semibold">{profileName(profile)}</span>
            <span className="block truncate text-sm text-muted">{profileNote(profile)}{profile.nickname && profile.nickname !== profile.name && t(` · nel launcher ${profile.name}`, ` · in the launcher ${profile.name}`)}</span>
          </span>
          <select
            className="field w-full"
            aria-label={t(`Account di ${profileName(profile)}`, `Account of ${profileName(profile)}`)}
            value={owner?.id ?? ""}
            disabled={isPending}
            onChange={(event) => give(profile.id, profileName(profile), event.target.value || null, owner?.id ?? null)}
          >
            <option value="">{t("Nessun account", "No account")}</option>
            {data.users.map((user) => <option key={user.id} value={user.id}>{user.name}</option>)}
          </select>
        </li>
      ))}
    </ul>
  );
}

const Block = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="grid gap-3 border-t border-line pt-4 first:border-0 first:pt-0">
    <h3 className="font-semibold">{title}</h3>
    {children}
  </section>
);

const PasswordField = ({ label }: { label: string }) => (
  <label className="grid gap-1.5">
    {label}
    {/* Seen while typing: it has to be told to somebody */}
    <input name="password" className="field" autoComplete="off" autoCapitalize="none" spellCheck={false} required minLength={8} maxLength={128} />
    <span className="text-sm text-muted">{t("Almeno 8 caratteri.", "At least 8 characters.")}</span>
  </label>
);

function UserSheet({ user, data, onClose }: { user: AdminUser; data: AdminData; onClose: () => void }) {
  const { give, isPending } = useAssign(data.users);
  const password = useAdminAct("password");
  const remove = useAdminAct("remove");
  const free = (data.profiles ?? []).filter((profile) => !data.users.some((other) => other.profileIds.includes(profile.id)));

  const reset = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    password.mutate({ userId: user.id, password: String(new FormData(form).get("password")) }, {
      onSuccess: () => {
        form.reset();
        toast(t(`Password di ${user.name} cambiata`, `Password of ${user.name} changed`));
      },
    });
  };

  return (
    <Sheet title={user.name} onClose={onClose}>
      {(close) => (
        <div className="grid gap-6">
          <Block title={t("Profili di gioco", "Game profiles")}>
            {user.profileIds.length === 0 && <p className="text-muted">{t("Nessun profilo collegato.", "No linked profile.")}</p>}
            {user.profileIds.length > 0 && (
              <ul className="divide-y divide-line border-y border-line">
                {user.profileIds.map((id) => {
                  const profile = data.profiles?.find((entry) => entry.id === id) ?? null;
                  return (
                    <li key={id} className="flex items-center justify-between gap-3 py-2">
                      <span className="min-w-0">
                        <span className="block truncate font-semibold">{profileName(profile)}</span>
                        <span className="block truncate text-sm text-muted">{profile ? profileNote(profile) : data.profiles ? t("Non c'è più sul server", "No longer on the server") : id}</span>
                      </span>
                      <button type="button" className="btn-quiet shrink-0" aria-label={t(`Scollega ${profileName(profile)}`, `Unlink ${profileName(profile)}`)} disabled={isPending} onClick={() => give(id, profileName(profile), null, user.id, !!profile)}>{t("Scollega", "Unlink")}</button>
                    </li>
                  );
                })}
              </ul>
            )}
            {free.length > 0 && (
              <select className="field w-full" aria-label={t("Aggiungi un profilo libero", "Add a free profile")} value="" disabled={isPending} onChange={(event) => give(event.target.value, profileName(free.find((profile) => profile.id === event.target.value) ?? null), user.id, null)}>
                <option value="" disabled>{t("Aggiungi un profilo libero…", "Add a free profile…")}</option>
                {free.map((profile) => <option key={profile.id} value={profile.id}>{profileName(profile)}</option>)}
              </select>
            )}
          </Block>
          {user.isAdmin ? (
            <Block title={t("Accesso", "Sign in")}>
              <p className="text-pretty text-muted">{t("Email e password dell'amministratore si cambiano solo nel file tarkompanion.json, nella cartella della mod sul server.", "The email and password of the administrator are changed only in the file tarkompanion.json, in the folder of the mod on the server.")}</p>
              <p className="truncate font-semibold">{user.email}</p>
            </Block>
          ) : (
            <>
              <Block title={t("Nuova password", "New password")}>
                <form className="grid gap-3" onSubmit={reset}>
                  <PasswordField label={t("Password da dare all'utente", "Password to give to the user")} />
                  {password.isError && <Problem>{explain(password.error)}</Problem>}
                  <Action type="submit" busy={password.isPending} busyLabel={t("Salvo…", "Saving…")}>{t("Cambia password", "Change password")}</Action>
                  <p className="text-sm text-pretty text-muted">{t("Chi è già dentro con quella vecchia deve rientrare.", "Whoever is in with the old one has to sign in again.")}</p>
                </form>
              </Block>
              <Block title={t("Elimina account", "Delete account")}>
                <p className="text-pretty text-muted">{t("Sparisce solo l'account del sito, con i percorsi salvati sulle mappe. I profili di gioco restano e tornano liberi.", "Only the account of the site goes away, with the routes saved on the maps. The game profiles stay, and are free again.")}</p>
                {remove.isError && <Problem>{explain(remove.error)}</Problem>}
                <Confirm
                  busy={remove.isPending}
                  label={t(`Elimina ${user.name}`, `Delete ${user.name}`)}
                  sure={t("Sì, elimina per sempre", "Yes, delete for good")}
                  onConfirm={() => remove.mutate({ userId: user.id }, { onSuccess: () => { toast(t(`${user.name} eliminato`, `${user.name} deleted`)); close(); } })}
                />
              </Block>
            </>
          )}
        </div>
      )}
    </Sheet>
  );
}

function NewUser({ onClose }: { onClose: () => void }) {
  const create = useAdminAct("create");
  return (
    <Sheet title={t("Nuovo utente", "New user")} onClose={onClose}>
      {(close) => (
        <form
          className="grid gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            const form = new FormData(event.currentTarget);
            const username = String(form.get("username")).trim();
            create.mutate({ username, password: String(form.get("password")) }, { onSuccess: () => { toast(t(`${username} può entrare`, `${username} can sign in`)); close(); } });
          }}
        >
          <label className="grid gap-1.5">
            {t("Nome utente", "Username")}
            <input name="username" className="field" autoComplete="off" autoCapitalize="none" spellCheck={false} required minLength={3} maxLength={24} pattern="[A-Za-z0-9_.]+" title={t("Lettere, numeri, punti e trattini bassi", "Letters, numbers, dots and underscores")} />
          </label>
          <PasswordField label="Password" />
          {create.isError && <Problem>{explain(create.error)}</Problem>}
          <Action type="submit" busy={create.isPending} busyLabel={t("Creo…", "Creating…")}>{t("Crea utente", "Create user")}</Action>
        </form>
      )}
    </Sheet>
  );
}

function Users({ data, search }: { data: AdminData; search: string }) {
  const [openId, setOpenId] = useState<string | null>(null);
  const [isAdding, setIsAdding] = useState(false);
  const open = data.users.find((user) => user.id === openId);
  const rows = data.users.filter((user) => user.name.toLowerCase().includes(search));
  const describe = (user: AdminUser) => {
    const names = user.profileIds.map((id) => data.profiles?.find((profile) => profile.id === id)).flatMap((profile) => (profile ? [profileName(profile)] : []));
    return names.join(", ") || (user.profileIds.length && !data.profiles ? t(`${user.profileIds.length} profili`, `${user.profileIds.length} profiles`) : t("Nessun profilo", "No profile"));
  };
  return (
    <div className="grid gap-4">
      {rows.length === 0 && <Notice icon="search">{t("Nessun utente con questo nome.", "No user with this name.")}</Notice>}
      {rows.length > 0 && (
        <ul className="divide-y divide-line border-y border-line">
          {rows.map((user) => (
            <li key={user.id}>
              <button type="button" className="grid min-h-16 w-full grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-3 px-2 py-2.5 text-left transition-colors duration-150 hover:bg-raised active:bg-raised" onClick={() => setOpenId(user.id)}>
                <span className="min-w-0">
                  <span className="flex items-center gap-2">
                    <span className="truncate font-semibold">{user.name}</span>
                    {user.isAdmin && <span className="shrink-0 text-sm text-brass">{t("Amministratore", "Administrator")}</span>}
                  </span>
                  <span className="block truncate text-sm text-muted">{describe(user)}</span>
                </span>
                <span className="hidden text-sm text-muted sm:block">{t(`Dal ${formatDay(user.createdAt)}`, `Since ${formatDay(user.createdAt)}`)}</span>
                <Glyph name="next" className="size-4 text-muted" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <button type="button" className="btn-quiet flex items-center justify-center gap-2 justify-self-start" onClick={() => setIsAdding(true)}><Glyph name="plus" />{t("Nuovo utente", "New user")}</button>
      {open && <UserSheet key={open.id} user={open} data={data} onClose={() => setOpenId(null)} />}
      {isAdding && <NewUser onClose={() => setIsAdding(false)} />}
    </div>
  );
}

export function AdminView() {
  const admin = useAdmin();
  const [part, setPart] = useState<"profiles" | "users" | "updates">("profiles");
  const [text, setText] = useState("");
  const hasNews = useMe().data?.hasUpdateNews;
  const search = text.trim().toLowerCase();
  return (
    <div className="mx-auto grid max-w-3xl gap-5">
      <h1 className="text-2xl font-semibold">{t("Amministrazione", "Administration")}</h1>
      <div className="flex flex-wrap items-center gap-3">
        <Choice
          hideLabel
          label={t("Cosa gestire", "What to manage")}
          value={part}
          onChange={setPart}
          options={[
            { value: "profiles", label: t("Profili di gioco", "Game profiles") },
            { value: "users", label: t("Utenti", "Users") },
            { value: "updates", label: hasNews ? t("Aggiornamenti •", "Updates •") : t("Aggiornamenti", "Updates") },
          ]}
        />
        {part !== "updates" && <SearchField className="min-w-52 flex-1" label={part === "profiles" ? t("Cerca profilo o account", "Search profile or account") : t("Cerca utente", "Search user")} value={text} onChange={setText} />}
      </div>
      {part === "updates" && <UpdatesView />}
      {part !== "updates" && admin.isPending && <Bones label={t("Carico…", "Loading…")} />}
      {admin.isError && !admin.data && <Notice tone="bad">{explain(admin.error)}</Notice>}
      {part !== "updates" && admin.data && <div key={part} className="enter-fade">{part === "profiles" ? <Profiles data={admin.data} search={search} /> : <Users data={admin.data} search={search} />}</div>}
    </div>
  );
}
