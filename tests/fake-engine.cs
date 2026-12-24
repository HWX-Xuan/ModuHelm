// Test-only fake OpenAI-compatible engine. Compiled into a temp directory by load-diagnosis.cjs.
// It accepts the same --alias/--port/-m arguments llama.cpp receives, writes stage lines to stderr
// and serves /v1/models, /health and /v1/chat/completions over loopback TCP. Never used for real inference.
using System;
using System.Collections.Generic;
using System.IO;
using System.Net;
using System.Net.Sockets;
using System.Text;
using System.Threading;

class FakeEngine {
    static string alias = "fake";
    static int port = 0;
    static string cfg = "";
    static bool wrongAlias = false;
    static int chatDelayMs = 0;
    static Dictionary<string, string> ReadCfg(string p) {
        var d = new Dictionary<string, string>();
        if (p != "" && File.Exists(p)) foreach (var l in File.ReadAllLines(p)) {
            var i = l.IndexOf('=');
            if (i > 0) d[l.Substring(0, i).Trim()] = l.Substring(i + 1).Trim();
        }
        return d;
    }
    static void Main(string[] args) {
        string model = "";
        for (int i = 0; i < args.Length - 1; i++) {
            if (args[i] == "--alias") alias = args[i + 1];
            else if (args[i] == "--port") int.TryParse(args[i + 1], out port);
            else if (args[i] == "-m") model = args[i + 1];
        }
        cfg = Environment.GetEnvironmentVariable("FAKE_ENGINE_CFG") ?? "";
        var d = ReadCfg(cfg);
        int delay = 200; if (d.ContainsKey("delayMs")) int.TryParse(d["delayMs"], out delay);
        if (d.ContainsKey("chatDelayMs")) int.TryParse(d["chatDelayMs"], out chatDelayMs);
        if (d.ContainsKey("wrongAlias") && d["wrongAlias"] == "1") wrongAlias = true;
        string mode = d.ContainsKey("mode") ? d["mode"] : "ok";
        string pidfile = d.ContainsKey("pidfile") ? d["pidfile"] : "";
        int exitCode = 0; if (d.ContainsKey("exitCode")) int.TryParse(d["exitCode"], out exitCode);
        Console.Error.WriteLine("0.00.001.000 I srv  llama_server: initializing ...");
        if (pidfile != "") { try { File.AppendAllText(pidfile, System.Diagnostics.Process.GetCurrentProcess().Id + "\r\n"); } catch {} }
        Console.Error.WriteLine("0.00.010.000 I srv    load_model: loading model '" + model + "'");
        Console.Error.Flush();
        Thread.Sleep(delay);
        if (exitCode != 0) { Console.Error.WriteLine("simulated engine failure exit " + exitCode); Console.Error.Flush(); Environment.Exit(exitCode); }
        if (mode == "hang") { Thread.Sleep(Timeout.Infinite); }
        Console.Error.WriteLine("0.05.000.000 I srv    load_model: initializing, n_slots = 1, n_ctx_slot = 2048, kv_unified = 'true'");
        Console.Error.WriteLine("0.05.100.000 I srv  server_run_i: model loaded");
        Console.Error.Flush();
        var listener = new TcpListener(IPAddress.Loopback, port);
        listener.Start();
        Console.Error.WriteLine("0.05.200.000 I srv  HTTP server: server is listening on 127.0.0.1:" + port);
        Console.Error.Flush();
        while (true) {
            var client = listener.AcceptTcpClient();
            ThreadPool.QueueUserWorkItem(_ => Handle(client));
        }
    }
    static string ReadHeaders(Stream s, out int len) {
        len = 0; var buf = new List<byte>(); int b;
        while ((b = s.ReadByte()) >= 0) {
            buf.Add((byte)b);
            if (buf.Count >= 4 && buf[buf.Count-4] == 13 && buf[buf.Count-3] == 10 && buf[buf.Count-2] == 13 && buf[buf.Count-1] == 10) break;
        }
        var head = Encoding.ASCII.GetString(buf.ToArray());
        foreach (var line in head.Split(new[]{"\r\n"}, StringSplitOptions.RemoveEmptyEntries)) {
            if (line.ToLowerInvariant().StartsWith("content-length:")) int.TryParse(line.Substring(15).Trim(), out len);
        }
        return head;
    }
    static void WriteHeaders(Stream s, string type, long len) {
        var h = "HTTP/1.1 200 OK\r\nContent-Type: " + type + "\r\nContent-Length: " + len + "\r\nConnection: close\r\n\r\n";
        var b = Encoding.ASCII.GetBytes(h); s.Write(b, 0, b.Length);
    }
    static void Send(Stream s, string type, string body) {
        var b = Encoding.UTF8.GetBytes(body); WriteHeaders(s, type, b.Length); s.Write(b, 0, b.Length); s.Flush();
    }
    static void Handle(TcpClient client) {
        try {
            using (client) using (var s = client.GetStream()) {
                s.ReadTimeout = 30000;
                int len; var head = ReadHeaders(s, out len);
                var first = head.Split(new[]{"\r\n"}, StringSplitOptions.None)[0].Split(' ');
                var path = first.Length > 1 ? first[1] : "/";
                var body = new byte[len]; int got = 0;
                while (got < len) { int n = s.Read(body, got, len - got); if (n <= 0) break; got += n; }
                var text = Encoding.UTF8.GetString(body);
                if (path == "/v1/models") {
                    var id = wrongAlias ? "wrong-identity" : alias;
                    Send(s, "application/json", "{\"data\":[{\"id\":\"" + id + "\",\"object\":\"model\"}]}");
                } else if (path == "/health") {
                    Send(s, "application/json", "{\"status\":\"ok\"}");
                } else if (path == "/v1/chat/completions") {
                    if (text.Contains("\"stream\":true")) {
                        var h = "HTTP/1.1 200 OK\r\nContent-Type: text/event-stream\r\nConnection: close\r\n\r\n";
                        var hb = Encoding.ASCII.GetBytes(h); s.Write(hb, 0, hb.Length); s.Flush();
                        var c1 = Encoding.UTF8.GetBytes("data: {\"choices\":[{\"delta\":{\"content\":\"模拟回复\"}}]}\n\n");
                        s.Write(c1, 0, c1.Length); s.Flush();
                        if (chatDelayMs > 0) Thread.Sleep(chatDelayMs);
                        var c2 = Encoding.UTF8.GetBytes("data: [DONE]\n\n");
                        s.Write(c2, 0, c2.Length); s.Flush();
                    } else {
                        Send(s, "application/json", "{\"choices\":[{\"message\":{\"role\":\"assistant\",\"content\":\"模拟回复\"},\"finish_reason\":\"stop\"}],\"usage\":{\"prompt_tokens\":3,\"completion_tokens\":2}}");
                    }
                } else { Send(s, "application/json", "{\"status\":\"ok\"}"); }
            }
        } catch {}
    }
}
