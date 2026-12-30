"use client";
import { useEffect, useState, useRef, FormEvent } from "react";
import {
  LayoutDashboard,
  ContactRound,
  UsersRound,
  Images,
  SlidersHorizontal,
  ScrollText,
  Plus,
  Pause,
  Play,
  Send,
  Clock3,
  TriangleAlert,
  ArrowUpRight,
  Copy,
  X,
  Inbox,
  Check,
  FlaskConical,
  ArrowRight,
  Trash2,
  MessageCircle,
  ChevronDown,
  Search,
} from "lucide-react";
import type { State } from "../lib/state";
const tabs = ["Przegląd", "Leady", "Konta", "Galeria", "Reguły i AI", "Logi"];
const icons = [
  LayoutDashboard,
  ContactRound,
  UsersRound,
  Images,
  SlidersHorizontal,
  ScrollText,
];
const categories = ["szafy", "kuchnie", "lazienka", "garderoba", "inne"];
const labels: Record<string, string> = {
  REVIEW: "Do oceny",
  QUEUED: "W kolejce",
  SIMULATED: "Symulacja",
  SENT: "Wysłano",
  MANUAL: "Ręcznie",
  FAILED: "Błąd",
  SKIPPED: "Pominięto",
  GENERATING: "Tworzenie",
  IN_PROGRESS: "W toku",
  CANCELLED: "Anulowano",
  RUNNING: "W toku",
  COMPLETED: "Zakończono",
};
const date = (value: Date) =>
  new Date(value).toLocaleString("pl-PL", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
const kind = (k: string) => (k === "DM" ? "Wiadomość" : "Komentarz");
function Badge({ value }: { value: string }) {
  return <span className={"badge " + value}>{labels[value] || value}</span>;
}
function Empty({ children }: { children: React.ReactNode }) {
  return (
    <div className="empty">
      <Inbox size={29} />
      {children}
    </div>
  );
}
function Category({ optional = false }) {
  return (
    <label>
      Kategoria
      <select name="category">
        {optional && <option value="">Wykryj z opisu</option>}
        {categories.map((c) => (
          <option key={c} value={c}>
            {c === "lazienka" ? "łazienka" : c}
          </option>
        ))}
      </select>
    </label>
  );
}
export default function Home() {
  const [data, set] = useState<State>();
  const [tab, go] = useState(0),
    [adding, add] = useState(false),
    [query, search] = useState(""),
    [note, notify] = useState(""),
    [busy, wait] = useState(false),
    [offline, fail] = useState(false);
  const [reviewOnly, showReviews] = useState(false);
  const [focus, select] = useState(0);
  const dialog = useRef<HTMLDialogElement>(null);
  async function load() {
    try {
      const r = await fetch("/api/state", { cache: "no-store" });
      if (!r.ok) throw Error();
      set(await r.json());
      fail(false);
    } catch {
      fail(true);
    }
  }
  useEffect(() => {
    load();
    const id = setInterval(load, 4000);
    return () => clearInterval(id);
  }, []);
  useEffect(() => {
    if (adding) dialog.current?.showModal();
  }, [adding]);
  useEffect(() => {
    if (note) {
      const t = setTimeout(() => notify(""), 4500);
      return () => clearTimeout(t);
    }
  }, [note]);
  async function post(route: string, body: object) {
    wait(true);
    try {
      const r = await fetch("/api/" + route, {
        method: "POST",
        ...(body instanceof FormData
          ? { body }
          : {
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify(body),
            }),
      });
      const j = await r.json();
      if (!r.ok) throw Error(j.error);
      await load();
      notify(
        j.id
          ? "Lead #" + j.id + " · " + (labels[j.status] || j.status)
          : "Zapisano",
      );
      return j;
    } catch (e) {
      notify(e instanceof Error ? e.message : "Błąd połączenia");
    } finally {
      wait(false);
    }
  }
  if (!data)
    return (
      <div className="empty">
        {offline
          ? "Brak połączenia z bazą. Ponawiam próbę…"
          : "Ładowanie panelu…"}
      </div>
    );
  const {
    settings: s,
    accounts,
    leads,
    media,
    logs,
    queue,
    online,
    discord,
  } = data;
  const navigate = (i: number) => {
    search("");
    showReviews(false);
    select(0);
    go(i);
  };
  const control = (key: "dry" | "paused") => {
    if (
      key === "dry" &&
      s.dry &&
      !confirm(
        "Włączyć wysyłkę przez API Meta i automatyczne komentarze Patchright w skonfigurowanych grupach dla nowych leadów?",
      )
    )
      return;
    post("settings", { [key]: !s[key] });
  };
  async function session(e: FormEvent<HTMLFormElement>, id: number) {
    e.preventDefault();
    const form = e.currentTarget;
    const fd = new FormData(form);
    const field = String(fd.get("cookies") || "").trim();
    const proxy = String(fd.get("proxy") || "").trim();
    let cookies;
    if (field)
      try {
        cookies = JSON.parse(field);
      } catch {
        notify("Oczekiwano tablicy cookies w formacie JSON.");
        return;
      }
    if (await post("accounts/session", { id, cookies, proxy: proxy || null }))
      form.reset();
  }
  async function submit(e: FormEvent<HTMLFormElement>, route: string) {
    e.preventDefault();
    const form = e.currentTarget,
      fd = new FormData(form);
    const body: Record<string, unknown> = Object.fromEntries(fd);
    for (const field of ["hours", "daily", "minPrice", "maxKm"])
      if (field in body) body[field] = Number(body[field]);
    if (route === "leads") {
      if (!body.category) delete body.category;
      body.simulate = s.dry || !!body.simulate;
      if (body.recipient && !body.inboundAt) {
        notify("Podaj datę ostatniej wiadomości klienta");
        return;
      }
      if (body.recipient)
        body.contact = {
          recipient: body.recipient,
          accountId: Number(body.accountId),
          inboundAt: new Date(String(body.inboundAt)).toISOString(),
        };
    }
    const result = await post(route, route === "media" ? fd : body);
    if (!result) return;
    if (route === "leads") {
      dialog.current?.close();
      navigate(1);
      select(result.id);
    }
    if (route !== "settings") form.reset();
  }
  const match = (v: unknown) =>
    JSON.stringify(v).toLowerCase().includes(query.toLowerCase());
  const pending = leads.filter((l) => l.status === "REVIEW");
  const actor = accounts.find(
    (a) => a.pageId === data.facebook.pageId && a.active,
  );
  const filtered = (reviewOnly ? pending : leads)
    .filter(match)
    .sort(
      (a, b) =>
        Number(b.id === focus) - Number(a.id === focus) ||
        (reviewOnly
          ? Number(!!(b.fields as Record<string, string>)?.Priorytet) -
            Number(!!(a.fields as Record<string, string>)?.Priorytet)
          : 0),
    );
  const cancel = (id: number) => (
    <button
      title="Anuluj zadanie"
      aria-label="Anuluj zadanie"
      className="plain"
      onClick={() => post("tasks/cancel", { id })}
    >
      <X />
    </button>
  );
  const find = (
    <label className="search">
      <Search />
      <input
        placeholder="Szukaj…"
        value={query}
        onChange={(e) => search(e.target.value)}
      />
    </label>
  );
  const toast = note && (
    <div role="status" className="toast">
      {note}
    </div>
  );
  return (
    <div className="shell">
      <aside>
        <div className="logo">
          <span className="mark">
            <i />
            <i />
            <i />
          </span>
          Fejs
        </div>
        <small className="navtitle">PRZESTRZEŃ ROBOCZA</small>
        <nav>
          {tabs.map((name, i) => {
            const Icon = icons[i];
            return (
              <button
                key={i}
                className={i === tab ? "active" : ""}
                onClick={() => navigate(i)}
              >
                <Icon />
                {name}
              </button>
            );
          })}
        </nav>
        <div className="foot">
          <div>
            <i className={online ? "dot" : "dot off"} />
            Worker {online ? "aktywny" : "offline"}
          </div>
          <div>
            <i className={online && discord ? "dot" : "dot off"} />
            Discord {online && discord ? "aktywny" : "offline"}
          </div>
          <div className="company">
            <b>PS</b>
            <div>
              Proportio Studio<small>Panel lokalny</small>
            </div>
          </div>
        </div>
      </aside>
      <main>
        <header>
          <div className="crumb">
            Proportio Studio <span>/</span> <strong>{tabs[tab]}</strong>
          </div>
          <div className="row">
            <button
              disabled={busy}
              className={"toggle " + (s.dry ? "dry" : "live")}
              onClick={() => control("dry")}
            >
              <FlaskConical />
              {s.dry ? "Symulacja" : "Wysyłka"}
              <i />
            </button>
            <button disabled={busy} onClick={() => control("paused")}>
              {s.paused ? (
                <>
                  <Play />
                  Wznów
                </>
              ) : (
                <>
                  <Pause />
                  Wstrzymaj
                </>
              )}
            </button>
          </div>
        </header>
        <section>
          {(offline || s.paused) && (
            <p className="warning">
              {offline ? "Utracono połączenie z panelem" : "Kolejka wstrzymana"}
            </p>
          )}
          {accounts
            .filter(
              (a) =>
                !a.active &&
                [
                  "CHECKPOINT",
                  "TOKEN_MISSING",
                  "SESSION_EXPIRED",
                  "HTTP_429",
                ].includes(a.health),
            )
            .map((a) => (
              <p key={a.id} className="warning" role="alert">
                Wstrzymano konto {a.name} · {a.health}. Sprawdź dostęp w
                zakładce Konta.
              </p>
            ))}
          <div className="heading">
            <div>
              <h1>{tabs[tab]}</h1>
              <p>
                {new Date().toLocaleDateString("pl-PL", {
                  weekday: "long",
                  day: "numeric",
                  month: "long",
                  year: "numeric",
                })}
              </p>
            </div>
            <button className="primary" onClick={() => add(true)}>
              <Plus />
              Dodaj lead
            </button>
          </div>
          {(tab === 0 || tab === 1) && (pending.length > 0 || reviewOnly) && (
            <div className="row wrap panel pad">
              <strong>Zapytania z grup</strong>
              <button
                onClick={() => {
                  navigate(1);
                  showReviews(true);
                }}
              >
                Do oceny ({pending.length})
              </button>
              {reviewOnly && (
                <button onClick={() => navigate(1)}>Wszystkie leady</button>
              )}
            </div>
          )}
          {tab === 0 && (
            <>
              <div className="stats">
                {[data.total, queue.length, data.sent, data.errors].map(
                  (n, i) => {
                    const Icon = [ContactRound, Clock3, Send, TriangleAlert][i];
                    return (
                      <article key={i}>
                        <div className="row">
                          <span className={"tile t" + i}>
                            <Icon />
                          </span>
                          {
                            [
                              "Leady dzisiaj",
                              "W kolejce",
                              "Wysłano dzisiaj",
                              "Błędy dzisiaj",
                            ][i]
                          }
                        </div>
                        <strong>{n}</strong>
                      </article>
                    );
                  },
                )}
              </div>
              <div className="panel">
                <div className="bar">
                  <h2>Kolejka zadań</h2>
                  <Badge
                    value={
                      s.paused ? "Wstrzymano" : online ? "Aktywna" : "Offline"
                    }
                  />
                </div>
                {queue.length ? (
                  <div>
                    {queue.map((t) => (
                      <div key={t.id} className="entry">
                        <MessageCircle />
                        <button
                          className="plain grow"
                          onClick={() => {
                            navigate(1);
                            select(t.leadId);
                          }}
                        >
                          {kind(t.kind)} · #{t.leadId}
                          <small>{t.lead.title}</small>
                        </button>
                        <span>{date(t.due)}</span>
                        <Badge value={t.status} />
                        {t.status !== "RUNNING" && cancel(t.id)}
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="hero">
                    <div>
                      <h3>Brak zadań w kolejce</h3>
                      <p>
                        Dodaj link do posta lub połącz kanał Discord,
                        <br />
                        aby przygotować pierwszą odpowiedź.
                      </p>
                      <button className="link" onClick={() => add(true)}>
                        Dodaj pierwszy lead <ArrowRight />
                      </button>
                    </div>
                    <Furniture />
                  </div>
                )}
              </div>
              <div className="panel">
                <div className="bar">
                  <h2>Ostatnie leady</h2>
                  <button className="link" onClick={() => navigate(1)}>
                    Wszystkie leady <ArrowUpRight />
                  </button>
                </div>
                {leads.length ? (
                  leads.slice(0, 5).map((l) => (
                    <div className="entry" key={l.id}>
                      <button
                        className="plain grow"
                        onClick={() => {
                          navigate(1);
                          select(l.id);
                        }}
                      >
                        {l.title}
                        <small>
                          {l.location || l.category} · {l.source}
                        </small>
                      </button>
                      <Badge value={l.status} />
                    </div>
                  ))
                ) : (
                  <Empty>Tu pojawią się ostatnie zapytania.</Empty>
                )}
              </div>
            </>
          )}
          {tab === 1 && (
            <>
              {find}
              {!filtered.length && <Empty>Brak pasujących leadów</Empty>}
              {filtered.map((l) => (
                <details
                  key={l.id + "-" + focus}
                  open={focus === l.id}
                  className="panel"
                >
                  <summary className="entry">
                    <div className="grow">
                      #{l.id} · {l.title}
                      <small>
                        {date(l.createdAt)} · {l.source} · {l.category}{" "}
                        {l.status === "REVIEW" && (
                          <>
                            · {l.groupKey}{" "}
                            {(l.fields as Record<string, string>)?.Priorytet &&
                              "· Priorytet"}
                          </>
                        )}
                        {l.dry ? "· Symulacja" : ""}
                      </small>
                    </div>
                    <Badge value={l.status} />
                    <ChevronDown />
                  </summary>
                  <div className="pad">
                    <a href={l.url} target="_blank" rel="noreferrer">
                      Otwórz post ↗
                    </a>
                    <p>{l.description}</p>
                    <strong>{l.reason}</strong>
                    {Object.entries(l.fields || {}).map(([k, v]) => (
                      <p key={k}>
                        {k} · {String(v)}
                      </p>
                    ))}
                    {l.status === "REVIEW" && (
                      <form
                        className="draft"
                        onSubmit={(event) => {
                          event.preventDefault();
                          const decision = (
                            event.nativeEvent as SubmitEvent
                          ).submitter?.getAttribute("value");
                          if (!decision) return;
                          const text = String(
                            new FormData(event.currentTarget).get("text"),
                          ).trim();
                          if (!text) return notify("Wpisz treść komentarza");
                          if (
                            decision === "publish" &&
                            !confirm(
                              "Przekazać komentarz do publikacji jako " +
                                actor?.name +
                                " pod postem #" +
                                l.id +
                                "?",
                            )
                          )
                            return;
                          post("leads/review", { id: l.id, decision, text });
                        }}
                      >
                        <label>
                          Treść komentarza
                          <textarea
                            required
                            maxLength={900}
                            name="text"
                            placeholder="Otwórz post i sprawdź, czy zapytanie jest aktualne."
                          />
                        </label>
                        <div className="row wrap">
                          <button type="submit" value="manual" disabled={busy}>
                            Do obsługi ręcznej
                          </button>
                          {actor &&
                            !s.dry &&
                            !s.paused &&
                            !l.dry &&
                            data.facebook.groups.includes(
                              l.groupKey.slice(7),
                            ) && (
                              <button
                                className="primary"
                                type="submit"
                                value="publish"
                                disabled={busy}
                              >
                                Zatwierdź publikację
                              </button>
                            )}
                          <button
                            type="button"
                            disabled={busy}
                            onClick={() =>
                              post("leads/review", {
                                id: l.id,
                                decision: "reject",
                              })
                            }
                          >
                            Odrzuć
                          </button>
                        </div>
                        <small>
                          Obsługa ręczna zapisuje komentarz do skopiowania. Nie
                          wyślemy wiadomości prywatnej.
                        </small>
                      </form>
                    )}
                    {l.tasks.map((t) => (
                      <div key={t.id} className="draft">
                        <div className="row wrap">
                          <strong>{kind(t.kind)}</strong>
                          <Badge value={t.status} />
                          {date(t.due)}{" "}
                          {accounts.find((a) => a.id === t.accountId)?.name}
                          {["QUEUED", "MANUAL"].includes(t.status) &&
                            cancel(t.id)}
                        </div>
                        <p>{t.text}</p>
                        {media.some((m) => m.id === t.mediaId) && (
                          <img
                            className="preview"
                            alt="Proponowana realizacja"
                            src={"/api/media/" + t.mediaId}
                          />
                        )}
                        {t.status === "MANUAL" && (
                          <button
                            onClick={() => post("tasks/done", { id: t.id })}
                          >
                            <Check />
                            Oznacz jako wykonane
                          </button>
                        )}
                        <button
                          onClick={async () => {
                            try {
                              await navigator.clipboard.writeText(t.text);
                              notify("Skopiowano");
                            } catch {
                              notify("Zaznacz tekst i skopiuj ręcznie");
                            }
                          }}
                        >
                          <Copy />
                          Kopiuj
                        </button>
                        {t.reason && t.reason !== t.status && (
                          <small>{t.reason}</small>
                        )}
                      </div>
                    ))}
                    {logs
                      .filter((x) => x.leadId === l.id)
                      .map((x) => (
                        <small key={x.id}>
                          {date(x.createdAt)} · {x.event}{" "}
                          {x.evidence && (
                            <a
                              target="_blank"
                              rel="noreferrer"
                              href={"/api/screenshots/" + x.id}
                            >
                              Zrzut ↗
                            </a>
                          )}
                        </small>
                      ))}
                  </div>
                </details>
              ))}
            </>
          )}
          {tab === 2 && (
            <>
              <article className="panel pad">
                <h2>Facebook · Patchright</h2>
                <p>
                  Odczyt grup ·{" "}
                  {data.facebook.discovery.join(", ") ||
                    "wyłączony (FB_DISCOVERY_GROUP_IDS)"}
                </p>
                {data.facebook.discovery.length > 0 && (
                  <small>
                    {s.paused || s.dry || !actor || !online
                      ? "Odczyt nieaktywny. Wymaga workera, aktywnej strony i trybu wysyłki bez pauzy."
                      : "Jedna grupa co 15 minut. Dopasowania znajdziesz w Leadach do oceny. Wyniki odczytu są w Logach."}
                  </small>
                )}
                {data.facebook.pageId && data.facebook.groups.length ? (
                  <>
                    <p>
                      Strona {data.facebook.pageId} ·{" "}
                      {accounts.find((a) => a.pageId === data.facebook.pageId)
                        ?.name || "Dodaj stronę poniżej"}
                    </p>
                    <p>Dozwolone grupy · {data.facebook.groups.join(", ")}</p>
                    <p>
                      {s.dry
                        ? "Symulacja jest aktywna. Worker nie uruchomi przeglądarki."
                        : "Przed publikacją worker sprawdzi sesję i nazwę strony w polu komentarza."}
                    </p>
                  </>
                ) : (
                  <p>
                    Automatyczne komentarze są wyłączone. Ustaw FB_PAGE_ID i
                    FB_GROUP_IDS w pliku .env, a następnie uruchom ponownie
                    panel i worker.
                  </p>
                )}
                <small>
                  Logowanie do profilu firmowego · npm run facebook:login
                </small>
              </article>
              <form
                className="panel pad gridform"
                onSubmit={(e) => submit(e, "accounts")}
              >
                <h2>Dodaj lub zaktualizuj stronę Meta</h2>
                <label>
                  Nazwa strony
                  <input name="name" required />
                </label>
                <label>
                  Identyfikator strony
                  <input name="pageId" pattern="[0-9]+" required />
                </label>
                <label>
                  Nazwa zmiennej z tokenem
                  <input
                    name="tokenName"
                    pattern="META_TOKEN_[A-Z0-9_]+"
                    placeholder="META_TOKEN_STUDIO"
                    required
                  />
                </label>
                <label>
                  Limit dzienny
                  <input
                    type="number"
                    min="1"
                    defaultValue="10"
                    name="daily"
                    required
                  />
                </label>
                <button type="submit" disabled={busy}>
                  <Check />
                  Zapisz konto
                </button>
              </form>
              {accounts.map((a) => (
                <article className="panel" key={a.id}>
                  <div className="entry">
                    <div className="grow">
                      {a.name} · {a.pageId}
                      <small>
                        {a.tokenName} · {a.health} · {a._count.tasks}/{a.daily}
                      </small>
                      <small>
                        Proxy · {a.session.proxy || "wyłączone"}{" "}
                        {a.session.pending
                          ? " · Import oczekuje na otwarcie profilu"
                          : ""}
                      </small>
                    </div>
                    <button
                      disabled={busy}
                      onClick={() =>
                        post("accounts/toggle", { id: a.id, active: !a.active })
                      }
                    >
                      {a.active ? "Wstrzymaj" : "Wznów"}
                    </button>
                  </div>
                  {a.pageId === data.facebook.pageId && (
                    <details className="pad">
                      <summary>Sesja firmowa i proxy</summary>
                      {a.active ? (
                        <p>Przed zmianą sesji wstrzymaj konto.</p>
                      ) : (
                        <form
                          onSubmit={(e) => session(e, a.id)}
                          autoComplete="off"
                        >
                          <p>
                            Używaj tylko własnej sesji firmowej. Import zastąpi
                            cookies Facebooka przy następnym otwarciu profilu.
                            Po zapisie wznów konto.
                          </p>
                          <label>
                            Cookies Facebooka · JSON
                            <textarea
                              name="cookies"
                              spellCheck={false}
                              autoComplete="off"
                              placeholder="Opcjonalna tablica JSON"
                              maxLength={500000}
                            />
                          </label>
                          <label>
                            Zmienna proxy z .env
                            <input
                              name="proxy"
                              defaultValue={a.session.proxy || ""}
                              placeholder="FB_PROXY_OFFICE"
                              pattern="FB_PROXY_[A-Z0-9_]+"
                            />
                          </label>
                          <button type="submit" disabled={busy}>
                            Zapisz ustawienia sesji
                          </button>
                          {a.session.pending && (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() =>
                                post("accounts/session", {
                                  id: a.id,
                                  cookies: null,
                                })
                              }
                            >
                              Usuń oczekujący import
                            </button>
                          )}
                        </form>
                      )}
                    </details>
                  )}
                </article>
              ))}
            </>
          )}
          {tab === 3 && (
            <>
              <form
                className="panel pad gridform"
                onSubmit={(e) => submit(e, "media")}
              >
                <label>
                  Zdjęcie realizacji
                  <input
                    name="photo"
                    type="file"
                    accept="image/png,image/jpeg,image/webp"
                    required
                  />
                </label>
                <Category />
                <button type="submit" disabled={busy}>
                  <Plus />
                  Dodaj zdjęcie
                </button>
              </form>
              <div className="gallery">
                {media.map((m) => (
                  <article key={m.id}>
                    <img alt={m.category} src={"/api/media/" + m.id} />
                    <div className="bar">
                      {m.category}
                      <button
                        aria-label="Usuń"
                        onClick={() =>
                          confirm("Usunąć zdjęcie?") &&
                          post("media/delete", { id: m.id })
                        }
                      >
                        <Trash2 />
                      </button>
                    </div>
                  </article>
                ))}
              </div>
            </>
          )}
          {tab === 4 && (
            <form
              className="panel pad gridform"
              onSubmit={(e) => submit(e, "settings")}
            >
              <h2>Filtry i limity</h2>
              <label>
                Wymagany początek tytułu
                <input name="prefix" defaultValue={s.prefix} />
              </label>
              {(["maxKm", "minPrice", "hours", "daily"] as const).map(
                (k, i) => (
                  <label key={k}>
                    {
                      [
                        "Maks. odległość (km, 0 wyłącza)",
                        "Min. wycena (zł, 0 wyłącza)",
                        "Okno duplikatów (h)",
                        "Limit wysyłek dziennie",
                      ][i]
                    }
                    <input
                      type="number"
                      min={i < 2 ? 0 : 1}
                      name={k}
                      defaultValue={s[k]}
                      required
                    />
                  </label>
                ),
              )}
              <h2>Generator odpowiedzi</h2>
              <label>
                Dostawca
                <select name="provider" defaultValue={s.provider}>
                  <option value="local">Szablon lokalny</option>
                  <option value="openai">OpenAI</option>
                  <option value="gemini">Gemini</option>
                </select>
              </label>
              <label>
                Model
                <input
                  name="model"
                  defaultValue={s.model}
                  placeholder="Domyślny"
                />
              </label>
              <label className="full">
                Instrukcja dla AI
                <textarea name="prompt" defaultValue={s.prompt} />
              </label>
              <button type="submit" disabled={busy}>
                <Check />
                Zapisz reguły
              </button>
            </form>
          )}
          {tab === 5 && (
            <>
              {find}
              <div className="panel">
                {logs.filter(match).map((l) => (
                  <div className="entry" key={l.id}>
                    <span>{date(l.createdAt)}</span>
                    <div className="grow">
                      {l.event}{" "}
                      {l.evidence && (
                        <a
                          target="_blank"
                          rel="noreferrer"
                          href={"/api/screenshots/" + l.id}
                        >
                          Zrzut ↗
                        </a>
                      )}
                      <small>
                        {l.leadId && "Lead #" + l.leadId}{" "}
                        {l.accountId && "Konto #" + l.accountId}
                      </small>
                    </div>
                    <Badge value={l.level} />
                  </div>
                ))}
                {!logs.filter(match).length && <Empty>Brak zdarzeń</Empty>}
              </div>
            </>
          )}
        </section>
      </main>
      {!adding && toast}
      {adding && (
        <dialog ref={dialog} onClose={() => add(false)}>
          <div className="bar">
            <h2>Nowy lead</h2>
            <button
              className="plain"
              aria-label="Zamknij"
              onClick={() => dialog.current?.close()}
            >
              <X />
            </button>
          </div>
          <form className="pad" onSubmit={(e) => submit(e, "leads")}>
            <label>
              Link do posta na Facebooku
              <input
                type="url"
                name="url"
                required
                placeholder="https://facebook.com/groups/…/permalink/…"
              />
            </label>
            <label>
              Opis zapytania
              <textarea
                name="description"
                placeholder="Rodzaj mebli, wymagania, lokalizacja…"
                maxLength={5000}
              />
            </label>
            <Category optional />
            {accounts.length > 0 && (
              <details>
                <summary>Odpowiedź na wiadomość w Messengerze</summary>
                <p>
                  Tylko dla rozmowy rozpoczętej przez klienta w ostatnich 24 h.
                </p>
                <label>
                  Strona
                  <select name="accountId">
                    {accounts.map((a) => (
                      <option key={a.id} value={a.id}>
                        {a.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  PSID klienta
                  <input name="recipient" pattern="[0-9]+" />
                </label>
                <label>
                  Ostatnia wiadomość klienta
                  <input type="datetime-local" name="inboundAt" />
                </label>
              </details>
            )}
            <label className="row">
              <input
                type="checkbox"
                name="simulate"
                defaultChecked={s.dry}
                disabled={s.dry}
              />
              Tylko symulacja
            </label>
            <button className="primary" type="submit" disabled={busy}>
              {busy ? "Przygotowuję…" : "Zapisz lead"}
              <ArrowRight />
            </button>
          </form>
          {toast}
        </dialog>
      )}
    </div>
  );
}
function Furniture() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 360 180"
      fill="none"
      stroke="#396758"
      strokeWidth="1.6"
      strokeLinejoin="round"
    >
      <circle cx="185" cy="93" r="79" fill="#d3e6cf" stroke="none" />
      <path
        d="M12 158h334M37 165h138m40 0h98M90 26h80v132H90z"
        fill="#fffdf5"
      />
      <path d="M90 26l15-9h80l-15 9m15-9v129l-15 12M130 26v132m-6-75v14m12-14v14M90 133h80" />
      <path d="M148 103h142v44H148z" fill="#fffdf5" />
      <path
        d="M148 103l18-11h142l-18 11m18-11v44l-18 11m-97-44v44m49-44v44m-27-33h9m-9 12h9m-9 12h9m-31-18h49m-49 14h49m-87 13v11m128-11v11m18-18v11M271 92q-14-19-2-29h19q11 11-2 29Z"
        fill="#fffdf5"
      />
      <path d="M277 63q-1-20 18-31m-16 20q-19-4-20-18 18 2 20 18m4-4q15-9 23-5-7 11-23 5M55 158v-48m-13 48v-48M25 110h48v-5H25zM49 105V78m-20 0h40l-10-23H39z" />
    </svg>
  );
}
