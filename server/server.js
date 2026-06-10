const https = require("https");
const fs = require("fs");
const path = require("path");

const PORT = 3000;
const sslOptions = {
  key: fs.readFileSync(path.join(__dirname, "key.pem")),
  cert: fs.readFileSync(path.join(__dirname, "cert.pem")),
};

const logFile = path.join(__dirname, "..", "logs", "server.log");

function log(message) {
  fs.mkdirSync(path.dirname(logFile), { recursive: true });

  const line = `[${new Date().toISOString()}] ${message}\n`;
  fs.appendFileSync(logFile, line);
  process.stdout.write(line);
}

const server = https.createServer(sslOptions, (req, res) => {
  log(`REQUEST HEADERS:\n${JSON.stringify(req.headers, null, 2)}`);

  const cookie = req.headers.cookie || "";

  if (req.url === "/download") {
    if (!cookie.includes("myCookie=myValue")) {
      res.statusCode = 500;
      return res.end("Cookie missing");
    }
    const content = "Hello from server\n";

    log("Sending Set-Cookie: foo=bar on /download");
    res.writeHead(200, {
      "Content-Type": "text/plain",
      "Content-Disposition": 'attachment; filename="test.txt"',
      "Set-Cookie": "foo=bar; Max-Age=86400; Path=/",
    });

    return res.end(content);
  }

  if (cookie.includes("myCookie=myValue")) {
    log("Sending Set-Cookie: foo=bar on default route");
    res.setHeader("Set-Cookie", "foo=bar; Max-Age=86400; Path=/");
    res.statusCode = 200;
    res.end("Cookie found");
  } else {
    res.statusCode = 500;
    res.end("Cookie missing");
  }

  log(`RESPONSE HEADERS:\n${JSON.stringify(res.getHeaders(), null, 2)}`);
});

server.listen(PORT, () => {
  console.log(`Server listening on ${PORT}`);
  console.log(`Logs: ${logFile}`);
});
