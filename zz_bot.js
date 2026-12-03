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
//   }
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
            say("the bot did not make it in. !bot to try again")
            return
        }
        setTimeout(watch, 2000)
    }

    // what ext-proxy answered: a bot is coming, or why none is
    const answered = (pending, status) => {
        if (S.pending !== pending) return
        if (status == 200) { say(`${pending.as} (a bot) is on its way, called by ${pending.by}. !bot leave sends the bots away`); return }
        S.pending = null
        S.askedAt = 0
        if (status == 503) say("no bot could come: they are all busy in other rooms. try again later")
        else if (status == 429) say("a bot was called a moment ago, try again in a few seconds")
        else { console.log("bot calls: ext-proxy answered " + status); say("no bot could come right now") }
    }

    const call = (player) => {
        const c = conf(), now = Date.now()
        if (!ready()) { say("bots can't be called in this room right now", player); return }
        if (S.pending) { say("a bot is already on its way", player); return }
        const wait = (c.cooldownSec == null ? 20 : c.cooldownSec) * 1000 - (now - S.askedAt)
        if (wait > 0) { say(`a bot was called a moment ago, try again in ${Math.ceil(wait / 1000)} s`, player); return }
        const free = freeName()
        if (!free) { say("that's a lot of bots already", player); return }
        const [name, i] = free
        const col = COLORS[i % COLORS.length]
        const botSet = Object.assign({}, c.set)
        const idle = c.idleLeaveMin == null ? 15 : c.idleLeaveMin
        if (idle > 0) botSet.__predIdleLeaveMin = idle
        const pending = { name: name.toLowerCase(), as: name, by: player.name, at: now }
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
