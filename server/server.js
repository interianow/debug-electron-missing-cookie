const https = require("https");
const fs = require("fs");
const path = require("path");

const PORT = 3000;
const sslOptions = {
  key: fs.readFileSync(path.join(__dirname, "key.pem")),
  cert: fs.readFileSync(path.join(__dirname, "cert.pem"))
};

const logFile = path.join(__dirname, "..", "logs", "server.log");

function log(message) {
  fs.mkdirSync(path.dirname(logFile), { recursive: true });

  const line = `[${new Date().toISOString()}] ${message}\n`;
  fs.appendFileSync(logFile, line);
  process.stdout.write(line);
}

const server = https.createServer(sslOptions, (req, res) => {
  log(`******* START *******`);
  log(`REQUEST HEADERS:\n${JSON.stringify(req.headers, null, 2)}`);

  const cookie = req.headers.cookie || "";

    if (req.url === "/download") {
    if(!cookie.includes("myCookie=myValue")) {
      res.statusCode = 500;

      log(' REQUEST IS BAD MISSING MYCOOKIE')

      log('Cookie is missing the `myCookie` value in request')
      log('***** END ****')
      return res.end("Cookie missing")
    } else {
      log(' REQUEST IS GOOD IT HAS MYCOOKIE')

    }
    const content = "Hello from server\n";

    const responseHeaders = {
      "Content-Type": "text/plain",
      "Content-Disposition": 'attachment; filename="test.txt"',
    };

    if (req.headers["x-enable-set-cookie"] === "true") {
      log("Sending Set-Cookie: foo=bar on /download");
      responseHeaders["Set-Cookie"] = "foo=bar; Max-Age=86400; Path=/";
    } else {
      log("Skipping Set-Cookie on /download (X-Enable-Set-Cookie not set)");
    }

    res.writeHead(200, responseHeaders);

      log('***** END ****')

    return res.end(content);
  }

  if (cookie.includes("myCookie=myValue")) {
    if (req.headers["x-enable-set-cookie"] === "true") {
      log("Sending Set-Cookie: foo=bar on default route");
      res.setHeader("Set-Cookie", "foo=bar; Max-Age=86400; Path=/");
    }
    res.statusCode = 200;
    res.end("Cookie found");
  } else {
    res.statusCode = 500;
    res.end("Cookie missing");
  }

  log(
    `RESPONSE HEADERS:\n${JSON.stringify(
      res.getHeaders(),
      null,
      2
    )}`
  );

  log(`******* END *******`);

});

server.listen(PORT, () => {
  console.log(`Server listening on ${PORT}`);
  console.log(`Logs: ${logFile}`);
});
