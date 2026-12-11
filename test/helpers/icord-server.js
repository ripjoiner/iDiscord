// The real iCord Profiles Worker, served over local HTTP with a SQLite "D1" and a fake Discord.
const fs = require("fs");
const path = require("path");
const http = require("http");
const { DatabaseSync } = require("node:sqlite");

const ACCOUNTS = {
    "code-alice-0000": { id: "111111111111111111", username: "alice" },
    "code-bob-000000": { id: "222222222222222222", username: "bob" }
};

function fakeD1() {
    const db = new DatabaseSync(":memory:");
    db.exec(fs.readFileSync(path.join(__dirname, "../../server/icord-profiles/schema.sql"), "utf8"));
    const stmt = (sql, args) => ({
        bind: (...a) => stmt(sql, a),
        first: async () => db.prepare(sql).get(...(args || [])) || null,
        all: async () => ({ results: db.prepare(sql).all(...(args || [])) }),
        run: async () => db.prepare(sql).run(...(args || [])),
        _run: () => db.prepare(sql).run(...(args || []))
    });
    return { db, prepare: sql => stmt(sql), batch: async list => { db.exec("BEGIN"); try { list.forEach(s => s._run()); db.exec("COMMIT"); } catch (e) { db.exec("ROLLBACK"); throw e; } } };
}

async function start() {
    globalThis.fetch = async (url, init) => {
        url = String(url);
        if (url.endsWith("/oauth2/token")) {
            const acc = ACCOUNTS[new URLSearchParams(String(init.body)).get("code")];
            return acc ? new Response(JSON.stringify({ access_token: "at-" + acc.id })) : new Response("{}", { status: 400 });
        }
        if (url.endsWith("/users/@me")) {
            const id = String(init.headers.authorization).replace("Bearer at-", "");
            return new Response(JSON.stringify(Object.values(ACCOUNTS).find(a => a.id === id)));
        }
        if (url.endsWith("/revoke")) return new Response("{}");
        throw new Error("unexpected fetch " + url);
    };
    const worker = (await import(path.join(__dirname, "../../server/icord-profiles/src/worker.js"))).default;
    const env = { DB: fakeD1(), DISCORD_CLIENT_ID: "123", DISCORD_CLIENT_SECRET: "secret" };
    const requests = [];
    const server = http.createServer((req, res) => {
        const chunks = [];
        req.on("data", c => chunks.push(c));
        req.on("end", async () => {
            requests.push(req.method + " " + req.url);
            const body = chunks.length ? Buffer.concat(chunks).toString("utf8") : undefined;
            const out = await worker.fetch(new Request("http://x" + req.url, { method: req.method, headers: req.headers, body }), env);
            res.writeHead(out.status, { "content-type": "application/json" });
            res.end(await out.text());
        });
    });
    await new Promise(r => server.listen(0, "127.0.0.1", r));
    return { url: "http://127.0.0.1:" + server.address().port, env, requests, close: () => server.close() };
}

module.exports = { start, ACCOUNTS };
