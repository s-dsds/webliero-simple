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
// Loaded after firebase.js (fdb, poolRef, listenForPoolEvents) and
// zz_1v1.js (notifyAdmins). Running the file again replaces the command.
function reloadPoolFromDatabase() {
    const path = `${baseRoomName}/${CONFIG.room_id}/pool`;
    try { if (poolRef) poolRef.off(); } catch (e) {}   // wherever the last reload pointed
    poolRef = fdb.ref(path);
    poolRef.off();              // the listeners of the first load: no doubles
    mypool = {};
    mypoolIdx = [];
    currentMap = 0;
    const tell = notifyAdmins;
    notifyAdmins = () => {};    // otherwise one line per map to every admin
    listenForPoolEvents();
    setTimeout(() => {
        notifyAdmins = tell;
        console.log("pool reloaded from " + path + ": " + mypoolIdx.length + " maps");
        notifyAdmins("map pool reloaded: " + mypoolIdx.length + " maps");
    }, 6000);
}

COMMAND_REGISTRY.add("poolreload", ["!poolreload: reloads the map pool from database"], (player) => {
    if (!CONFIG.pool_from_database || typeof fdb == "undefined" || !fdb) {
        announce("this room's map pool is not in the database", player);
        return false;
    }
    reloadPoolFromDatabase();
    return false;
}, COMMAND.ADMIN_ONLY);
