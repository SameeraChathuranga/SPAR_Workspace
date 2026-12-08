namespace SaveMor.HelpdeskManager;

internal static class Program
{
    [STAThread]
    private static void Main(string[] args)
    {
        ApplicationConfiguration.Initialize();
        // SaveMor-Helpdesk-Manager.exe --snapshot <file.png> [tab]  – saves a picture of the window (used for the guide)
        if (args.Length >= 2 && args[0] == "--snapshot") { Snapshot(args[1], args.Length > 2 && int.TryParse(args[2], out var t) ? t : 0); return; }
        Application.Run(new MainForm());
    }

    private static void Snapshot(string file, int tab)
    {
        var form = new MainForm { StartPosition = FormStartPosition.Manual, Location = new Point(-4000, -4000), ShowInTaskbar = false, Size = new Size(1100, 1300) };
        var timer = new System.Windows.Forms.Timer { Interval = 7000 };
        form.Shown += (_, _) => { form.SelectTab(tab); timer.Start(); };
        timer.Tick += (_, _) =>
        {
            timer.Stop();
            using var bmp = new Bitmap(form.Width, form.Height);
            form.DrawToBitmap(bmp, new Rectangle(Point.Empty, form.Size));
            bmp.Save(file, System.Drawing.Imaging.ImageFormat.Png);
            form.Close();
        };
        Application.Run(form);
    }
}
