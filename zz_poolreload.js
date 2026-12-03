// "!poolreload" (admins): reads the map pool again from the database.
//
// In its own file so that it can be loaded into a running room
// (wlhl run <room> zz_poolreload.js) without loading firebase.js again.
// The command used to live in firebase.js, where it
// - read "<room_id>/pool" instead of "simple/<room_id>/pool" on rooms
//   launched before 2023-08 (the CS room): the pool came back empty,
// - left the listeners of the first load in place and added its own, so
//   every later change of the pool was applied twice,
// - sent every admin one line per map.
//
// The pool is read first and swapped in one go: a game that ends during a
// reload still finds a map (next() on an empty pool throws), and a reload
// that fails leaves the pool as it was.
//
// Loaded after firebase.js (fdb, poolRef, listenForPoolEvents) and
// zz_1v1.js (notifyAdmins). Running the file again replaces the command.

// loadnewMap (firebase.js) tells the admins about every map it is handed,
// and the listeners hand it the whole pool once more after a reload: those
// lines, and only those, are dropped for a few seconds. The wrapper stays
// in place afterwards and lets everything through.
function poolReloadQuiet(ms) {
    const state = window.__poolReload = window.__poolReload || { until: 0 };
    state.until = Date.now() + ms;
    if (notifyAdmins.__poolQuiet) return;
    const real = notifyAdmins;
    const quiet = function (msg) {
        if (Date.now() < state.until && /has been added to the pool$/.test(String(msg))) return;
        return real.apply(this, arguments);
    };
    quiet.__poolQuiet = true;
    notifyAdmins = quiet;
}

function reloadPoolFromDatabase() {
    const path = `${baseRoomName}/${CONFIG.room_id}/pool`;
    const ref = fdb.ref(path);
    return ref.once('value').then((snap) => {
        const pool = {};
        snap.forEach((child) => { pool[child.key] = child.val(); });
        try { if (poolRef) poolRef.off(); } catch (e) {}   // wherever the last reload pointed
        ref.off();                  // the listeners of the first load: no doubles
        poolRef = ref;
        mypool = pool;
        shufflePool();
        currentMap = 0;
        poolReloadQuiet(5000);
        listenForPoolEvents();
        console.log("pool reloaded from " + path + ": " + mypoolIdx.length + " maps");
        notifyAdmins("map pool reloaded: " + mypoolIdx.length + " maps");
    }, (e) => {
        console.log("pool reload from " + path + " failed: " + e);
        notifyAdmins("map pool could not be reloaded, it stays as it was");
    });
}

COMMAND_REGISTRY.add("poolreload", ["!poolreload: reloads the map pool from database"], (player) => {
    if (!CONFIG.pool_from_database || typeof fdb == "undefined" || !fdb) {
        announce("this room's map pool is not in the database", player);
        return false;
    }
    reloadPoolFromDatabase();
    return false;
}, COMMAND.ADMIN_ONLY);
