using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net;
using System.Text;
using System.Threading.Tasks;
using System.Windows.Forms;

class Desktop : Form {
    readonly string folder = AppDomain.CurrentDomain.BaseDirectory;
    readonly string home;
    readonly int port;
    readonly Label status = new Label();
    readonly Button workspace = new Button(), record = new Button(), install = new Button(), results = new Button();
    readonly TextBox details = new TextBox();
    Process server;
    bool busy, starting;
    string lastText;
    string Url { get { return "http://127.0.0.1:" + port; } }

    Desktop(int listenPort) {
        port = listenPort;
        home = Environment.GetEnvironmentVariable("MEETING_TODO_HOME");
        bool bundled = File.Exists(Path.Combine(folder, "models", "ggml-small-q8_0.bin")) &&
            File.Exists(Path.Combine(folder, "bin", "whisper-cli.exe")) && File.Exists(Path.Combine(folder, "bin", "ffmpeg.exe"));
        if (bundled) home = folder;
        if (String.IsNullOrWhiteSpace(home)) home = Directory.Exists(@"D:\MeetingTodo-Local\models") ?
            @"D:\MeetingTodo-Local" : Path.Combine(folder, @"offline\MeetingTodo-Local");
        Text = "会后 · 会议记录转待办"; Font = new Font("Microsoft YaHei UI", 10);
        AutoScaleMode = AutoScaleMode.Dpi; ClientSize = new Size(570, 355);
        FormBorderStyle = FormBorderStyle.FixedDialog; MaximizeBox = false; StartPosition = FormStartPosition.CenterScreen;
        var heading = new Label { Text = "会议工作台", Font = new Font(Font.FontFamily, 18, FontStyle.Bold), AutoSize = true, Location = new Point(22, 17) };
        Controls.Add(heading);
        AddButton(workspace, "打开待办工作台", 22, 69);
        AddButton(record, "选择录音并转写", 210, 69);
        AddButton(results, "查看转写结果", 398, 69);
        AddButton(install, "安装离线模型", 22, 119);
        if (bundled) install.Visible = false;
        status.SetBounds(22, 178, 530, 40); Controls.Add(status);
        details.SetBounds(22, 219, 526, 114); details.Multiline = true; details.ReadOnly = true;
        details.ScrollBars = ScrollBars.Vertical; Controls.Add(details);
        status.Text = File.Exists(Path.Combine(home, "bin", "whisper-cli.exe")) ? "可选择录音进行本地转写。" : "首次转写录音前，请安装离线模型。已有文本可直接打开待办工作台。";
        workspace.Click += async delegate {
            starting = true; workspace.Enabled = false;
            try { await StartServer(); Open(Url); status.Text = "工作台已在浏览器打开，使用期间请保留此窗口。"; }
            catch (Exception ex) { Alert(ex); }
            finally { starting = false; workspace.Enabled = true; }
        };
        install.Click += async delegate { await Job("install.mjs", null); };
        record.Click += async delegate {
            using (var picker = new OpenFileDialog { Filter = "录音|*.m4a;*.mp3;*.wav;*.webm;*.mp4;*.ogg" })
                if (picker.ShowDialog(this) == DialogResult.OK) await Job("transcribe.mjs", picker.FileName);
        };
        results.Click += delegate {
            string target = lastText ?? Path.Combine(home, "transcripts");
            if (!File.Exists(target) && !Directory.Exists(target)) { status.Text = "尚未生成转写结果。"; return; }
            try { Open(target); } catch (Exception ex) { Alert(ex); }
        };
        FormClosing += delegate(object sender, FormClosingEventArgs e) {
            if (busy || starting) { e.Cancel = true; status.Text = "任务正在进行，完成后即可关闭。"; return; }
            StopServer();
        };
    }
    void AddButton(Button b, string label, int x, int y) {
        b.Text = label; b.SetBounds(x, y, 150, 42); Controls.Add(b);
    }
    static void Open(string path) { Process.Start(new ProcessStartInfo(path) { UseShellExecute = true }); }
    void Alert(Exception e) { status.Text = e.Message; }
    ProcessStartInfo Node(string args) {
        string exe = Path.Combine(folder, @"runtime\node.exe");
        if (!File.Exists(exe)) throw new FileNotFoundException("缺少包内运行程序，请完整解压桌面版。");
        var info = new ProcessStartInfo(exe, args) { WorkingDirectory = folder, UseShellExecute = false, CreateNoWindow = true };
        info.EnvironmentVariables["HOST"] = "127.0.0.1"; info.EnvironmentVariables["PORT"] = port.ToString();
        info.EnvironmentVariables["MEETING_TODO_HOME"] = home; return info;
    }
    bool Ready() {
        try {
            var req = (HttpWebRequest)WebRequest.Create(Url + "/"); req.Proxy = null; req.Timeout = 500;
            using (var res = req.GetResponse()) using (var reader = new StreamReader(res.GetResponseStream()))
                return reader.ReadToEnd().Contains("<title>会后 · 会议记录转待办</title>");
        } catch (WebException) { return false; }
    }
    async Task StartServer() {
        if (Ready()) return;
        StopServer(); server = Process.Start(Node("server.mjs"));
        for (int i = 0; i < 40; i++) {
            await Task.Delay(100);
            if (Ready()) return;
            if (server.HasExited) break;
        }
        StopServer(); throw new IOException("工作台启动失败，请检查端口 " + port + " 是否被其他程序占用。");
    }
    void StopServer() {
        if (server == null) return;
        try { if (!server.HasExited) { server.Kill(); server.WaitForExit(2000); } }
        finally { server.Dispose(); server = null; }
    }
    async Task Job(string script, string audio) {
        if (busy) return;
        busy = true; record.Enabled = install.Enabled = false; details.Clear();
        status.Text = audio == null ? "正在安装并校验模型…" : "正在本地转写…";
        try {
            var info = Node("offline/" + script + (audio == null ? "" : " \"" + audio + "\""));
            info.RedirectStandardOutput = info.RedirectStandardError = true;
            info.StandardOutputEncoding = info.StandardErrorEncoding = Encoding.UTF8;
            using (var p = new Process { StartInfo = info }) {
                DataReceivedEventHandler log = delegate(object sender, DataReceivedEventArgs e) {
                    if (String.IsNullOrWhiteSpace(e.Data)) return;
                    BeginInvoke((Action)delegate {
                        if (details.TextLength > 20000) details.Clear();
                        details.AppendText(e.Data + Environment.NewLine);
                        if (audio != null && e.Data.EndsWith("transcript.txt") && File.Exists(e.Data)) lastText = e.Data;
                    });
                };
                p.OutputDataReceived += log; p.ErrorDataReceived += log;
                p.Start(); p.BeginOutputReadLine(); p.BeginErrorReadLine();
                await Task.Run(() => p.WaitForExit());
                status.Text = p.ExitCode != 0 ? "任务未完成，请查看下方提示。" :
                    audio == null ? "安装完成，可以选择录音。" : "转写完成，点击「查看转写结果」打开文本。";
            }
        } catch (Exception ex) { Alert(ex); }
        finally { busy = false; record.Enabled = install.Enabled = true; }
    }
    [STAThread] static int Main(string[] args) {
        Application.EnableVisualStyles();
        bool check = args.Length == 1 && args[0] == "--check";
        using (var form = new Desktop(check ? 18944 : 3000)) {
            if (check) {
                int code = 1;
                form.Shown += async delegate {
                    try { await form.StartServer(); code = form.Ready() ? 0 : 1; }
                    finally { form.Close(); }
                };
                Application.Run(form); return code;
            }
            Application.Run(form); return 0;
        }
    }
}
