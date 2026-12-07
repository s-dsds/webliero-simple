// "!bot": a player calls a bot into the room.
//
//   !bot          a bot comes, when none is here (with bots here, they answer
//                 with their own list of commands)
//   !bot add      one more bot (also: more, call, new, spawn, come, +)
//   anything else (!bot leave, spec, play, quiet, max, easy, 0-10 …) is said
//                 to the bots, which act on it themselves
//
// How a bot gets here: this script asks ext-proxy (POST /api/roombot), which
// picks a bot server and sends the bot to this room (ext-proxy:
// botcalls_http.go, _specs/bots.md). The Extended room has the same command
// (its zz_bot.js); there the request goes up the launcher's link instead.
//
// Nothing happens without CONFIG.bot, which is not in this repository: the
// token in it is this room's key to the bots. A file next to the room's
// _conf sets it, loaded after the _conf and before or after this script:
//
//   CONFIG.bot = {
//     url:   "https://ext-proxy.fly.dev/api/roombot",
//     room:  "<this room's webliero code>",   // the token is made for it
//     token: "<from ext-proxy /admin/bot-room-token?room=<code>>",
//     label: "cs",                // how the room is named in the bots' admin
//     set:   { __predQuiet: true }, // settings of the called bots (optional)
//     off: false,                 // true: no calls
//     idleLeaveMin: 15,           // a called bot leaves after this many minutes
//                                 // with nobody in the game (0 = it stays)
//     cooldownSec: 20,            // time between two calls
//     minBots: 1,                 // how many bots play when no person does
//                                 // (default 1; 0 = the room calls none by itself)
//   }
//
// The room keeps minBots bots in the game by itself. It looks every few
// seconds: when no person is playing (an empty room, or everyone watching;
// the moment the last player goes to the spectators) and fewer than minBots
// bots are, it tells the bots that sit with the spectators because someone
// said "!bot spec" to play again (a line "!bot play" from the room, shown
// to that bot only), and calls bots, one at a time, until minBots are in
// the room. Bots called this way stay (no idleLeaveMin). While a person plays
// the room calls nobody: "!bot leave" or "!bot spec" then holds for as long
// as someone is in the game.
//
// The token dies with the room: a room that is launched again has a new
// code and needs a new token.
//
// A bot is a player whose name starts with "pred" (the bots tell each other
// apart the same way). Loaded after zz_1v1.js (announce). Running the file
// again replaces the command and keeps the hooks single.
(function () {
    const room = window.WLROOM
    const conf = () => (typeof CONFIG == "object" && CONFIG && CONFIG.bot) || {}
    const set = () => { const c = conf(); return !!(c.url && c.room && c.token) }   // this room has a key
    const ready = () => set() && !conf().off
    const WAIT_MS = 45000          // a bot joins within ~10 s; two servers may be tried first
    const HINT_EVERY_MS = 60000
    const NAMES = 9
    const COLORS = [[220, 60, 60], [60, 120, 220], [60, 200, 100], [230, 170, 40], [170, 80, 210]]
    const ADD = new Set(["add", "more", "call", "new", "spawn", "come", "+"])
    const COLOR = 0xE8C36A
    const MIN_BOTS = 1             // CONFIG.bot.minBots when it is not set
    const KEEP_EVERY_MS = 2000     // how often the room looks
    const SETTLE_MS = 8000         // nobody playing for this long before it acts (teams are cleared for a moment between games)
    const BENCH_MS = 20000         // a bot seen with the spectators this long is benched, not on its way in
    const RETRY_MS = 120000        // after a call that brought no bot
    const ROOM = { name: "the room (nobody playing)" }

    // (kept across a reload of this file)
    const S = window.__botCalls = window.__botCalls || { askedAt: 0, pending: null, hintAt: 0 }

    const isBotName = (name) => /^pred/i.test(String(name || ""))
    const botsHere = (exceptId) => room.getPlayerList().filter((p) => isBotName(p.name) && p.id !== exceptId)
    const peopleHere = (exceptId) => room.getPlayerList().filter((p) => !isBotName(p.name) && p.id !== exceptId)
    const here = (name) => room.getPlayerList().some((p) => String(p.name).toLowerCase() == name)
    const say = (msg, player) => announce(msg, player, COLOR)

    const freeName = () => {
        for (let i = 0; i < NAMES; i++) {
            const name = i == 0 ? "predator" : "predator-" + (i + 1)
            if (!here(name)) return [name, i]
        }
        return null
    }

    const watch = () => {
        const p = S.pending
        if (!p) return
        if (here(p.name)) { S.pending = null; return }   // it says hello by itself
        if (Date.now() - p.at >= WAIT_MS) {
            S.pending = null
            if (p.auto) S.retryAt = Date.now() + RETRY_MS      // (the room's own call: it tries again later, without a word)
            else say("the bot did not make it in. !bot to try again")
            return
        }
        setTimeout(watch, 2000)
    }

    // what ext-proxy answered: a bot is coming, or why none is
    const answered = (pending, status) => {
        if (S.pending !== pending) return
        if (status == 200) {
            if (!pending.auto) say(`${pending.as} (a bot) is on its way, called by ${pending.by}. !bot leave sends the bots away`)
            else if (peopleHere().length) say(`nobody is playing: ${pending.as} (a bot) is on its way`)
            return
        }
        S.pending = null
        if (pending.auto) {                                    // (the room's own call: it tries again later, without a word)
            if (status != 503 && status != 429) console.log("bot calls: ext-proxy answered " + status)
            S.retryAt = Date.now() + RETRY_MS
            return
        }
        S.askedAt = 0
        if (status == 503) say("no bot could come: they are all busy in other rooms. try again later")
        else if (status == 429) say("a bot was called a moment ago, try again in a few seconds")
        else { console.log("bot calls: ext-proxy answered " + status); say("no bot could come right now") }
    }

    // (auto: the room's own call, to keep minBots in the game: it says nothing
    // when it cannot call, and the bot it gets stays)
    const call = (player, auto) => {
        const c = conf(), now = Date.now()
        const no = (msg) => { if (!auto) say(msg, player) }
        if (!ready()) { no("bots can't be called in this room right now"); return }
        if (S.pending) { no("a bot is already on its way"); return }
        const wait = (c.cooldownSec == null ? 20 : c.cooldownSec) * 1000 - (now - S.askedAt)
        if (wait > 0) { no(`a bot was called a moment ago, try again in ${Math.ceil(wait / 1000)} s`); return }
        const free = freeName()
        if (!free) { no("that's a lot of bots already"); return }
        const [name, i] = free
        const col = COLORS[i % COLORS.length]
        const botSet = Object.assign({}, c.set)
        const idle = c.idleLeaveMin == null ? 15 : c.idleLeaveMin
        if (auto) delete botSet.__predIdleLeaveMin
        else if (idle > 0) botSet.__predIdleLeaveMin = idle
        const pending = { name: name.toLowerCase(), as: name, by: player.name, at: now, auto: !!auto }
        S.askedAt = now
        S.pending = pending
        // (text/plain: a request the browser sends without asking first)
        fetch(c.url, {
            method: "POST",
            headers: { "Content-Type": "text/plain" },
            body: JSON.stringify({
                room: c.room, token: c.token, label: c.label || "",
                call: { name: name, color: { r: col[0], g: col[1], b: col[2] }, by: player.name, set: botSet },
            }),
        }).then((r) => answered(pending, r.status), (e) => { console.log("bot calls: " + e); answered(pending, 0) })
        setTimeout(watch, 2000)
    }

    // minBots bots in the game when no person is (see the top of the file)
    S.keep = () => {
        const c = conf(), now = Date.now()
        const min = c.minBots == null ? MIN_BOTS : +c.minBots
        const list = room.getPlayerList()
        const bots = list.filter((p) => isBotName(p.name))
        const bench = S.bench = S.bench || {}, told = S.told = S.told || {}
        for (const id in bench) if (!bots.some((b) => b.id == id && b.team == 0)) { delete bench[id]; delete told[id] }
        const playing = bots.filter((b) => b.team != 0).length
        if (!ready() || !(min > 0) || list.some((p) => !isBotName(p.name) && p.team != 0) || playing >= min) { S.shortSince = 0; return }
        if (!S.shortSince) S.shortSince = now
        if (now - S.shortSince < SETTLE_MS) return
        for (const b of bots) {
            if (b.team != 0) continue
            if (!bench[b.id]) bench[b.id] = now
            // (a bot seen with the spectators for a while is benched, not on its way in: told once)
            if (now - bench[b.id] >= BENCH_MS && !told[b.id]) { told[b.id] = now; announce("!bot play: nobody is playing", b, COLOR) }
        }
        // A bot that is here counts, in the game or not: only the ones missing
        // from the room are called. (Counting the ones in the game filled the
        // room with bots on a map they wait out with the spectators, a race
        // before its start: every bot that came sat down and the next was called.)
        if (bots.length >= min || S.pending || now < (S.retryAt || 0)) return
        call(ROOM, true)
    }
    if (S.keepTimer) clearInterval(S.keepTimer)
    S.keepTimer = setInterval(() => { try { S.keep() } catch (e) { console.log("bot calls: " + e) } }, KEEP_EVERY_MS)

    // (this room's registry hides the chat line unless the command returns true)
    const command = (player, arg) => {
        if (!set()) return true                                   // a room without bots on call: as if there were no command
        const a = String(arg || "").toLowerCase()
        const bots = botsHere()
        if (ADD.has(a)) { call(player); return false }            // not shown: the bots would answer it
        if (bots.length == 0) {
            if (a == "") { call(player); return true }
            say("no bot is here. !bot calls one", player)
            return false
        }
        if (a == "") say("!bot add = one more bot", player)     // next to the bots' own list
        return true                                               // the bots hear it and answer
    }

    COMMAND_REGISTRY.add(["bot", "Bot", "BOT"], [
        "!bot: calls a bot to play against, when none is here",
        "!bot add: one more bot",
        "!bot leave: the bots go. !bot spec / play / quiet / talk / max / easy / auto / 0-10: the bots answer these themselves",
    ], command, false)

    // the last bot left: say how to get one back
    S.onLeave = (player) => {
        if (!isBotName(player.name) || !ready()) return
        const now = Date.now()
        if (botsHere(player.id).length > 0 || peopleHere(player.id).length == 0) return
        if (now - S.hintAt < HINT_EVERY_MS) return
        S.hintAt = now
        say("the bots left. !bot calls one back")
    }
    const prev = room.onPlayerLeave
    if (!prev || !prev.__botCalls) {
        const hooked = function () {
            const r = prev ? prev.apply(this, arguments) : undefined
            try { S.onLeave(arguments[0]) } catch (e) { console.log("bot calls: " + e) }
            return r
        }
        hooked.__botCalls = true
        room.onPlayerLeave = hooked
    }
    console.log("bot calls " + (ready() ? "ready" : "loaded, off: no CONFIG.bot"))
})()
