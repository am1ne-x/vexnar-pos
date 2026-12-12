using System;
using System.Collections.Generic;
using System.IO;
using System.Runtime.InteropServices;
using System.Text;

internal static class UiDump
{
    private delegate bool EnumProc(IntPtr hWnd, IntPtr lParam);

    [StructLayout(LayoutKind.Sequential)]
    private struct RECT { public int Left, Top, Right, Bottom; }

    [DllImport("user32.dll")] private static extern bool EnumWindows(EnumProc callback, IntPtr lParam);
    [DllImport("user32.dll")] private static extern bool EnumChildWindows(IntPtr parent, EnumProc callback, IntPtr lParam);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetWindowTextW(IntPtr hWnd, StringBuilder text, int count);
    [DllImport("user32.dll")] private static extern int GetWindowTextLengthW(IntPtr hWnd);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] private static extern int GetClassNameW(IntPtr hWnd, StringBuilder text, int count);
    [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);
    [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr hWnd);
    [DllImport("user32.dll")] private static extern bool GetWindowRect(IntPtr hWnd, out RECT rect);
    [DllImport("user32.dll")] private static extern bool PostMessageW(IntPtr hWnd, uint msg, IntPtr wParam, IntPtr lParam);

    private static int _target;
    private static StreamWriter _writer;

    private static void Main(string[] args)
    {
        _target = int.Parse(args[0]);
        bool close = args.Length > 1 && args[1] == "close";
        string output = args.Length > 2 ? args[2] : null;
        _writer = output != null ? new StreamWriter(output, false, new UTF8Encoding(false)) : new StreamWriter(Console.OpenStandardOutput(), new UTF8Encoding(false));

        List<IntPtr> windows = new List<IntPtr>();
        EnumWindows(delegate(IntPtr hWnd, IntPtr lParam)
        {
            uint pid;
            GetWindowThreadProcessId(hWnd, out pid);
            if (pid == (uint)_target && IsWindowVisible(hWnd)) windows.Add(hWnd);
            return true;
        }, IntPtr.Zero);

        _writer.WriteLine("windows: " + windows.Count);
        foreach (IntPtr hWnd in windows)
        {
            RECT rect;
            GetWindowRect(hWnd, out rect);
            _writer.WriteLine("WINDOW '" + Text(hWnd) + "' rect=" + rect.Left + "," + rect.Top + " " + (rect.Right - rect.Left) + "x" + (rect.Bottom - rect.Top));
            EnumChildWindows(hWnd, delegate(IntPtr child, IntPtr lParam)
            {
                RECT r;
                GetWindowRect(child, out r);
                string text = Text(child);
                string cls = Class(child);
                _writer.WriteLine("   " + cls + " '" + text + "' at " + r.Left + "," + r.Top + " " + (r.Right - r.Left) + "x" + (r.Bottom - r.Top));
                return true;
            }, IntPtr.Zero);
            if (close) PostMessageW(hWnd, 0x0010, IntPtr.Zero, IntPtr.Zero);
        }
        _writer.Flush();
        _writer.Dispose();
    }

    private static string Text(IntPtr hWnd)
    {
        StringBuilder builder = new StringBuilder(GetWindowTextLengthW(hWnd) + 2);
        GetWindowTextW(hWnd, builder, builder.Capacity);
        return builder.ToString();
    }

    private static string Class(IntPtr hWnd)
    {
        StringBuilder builder = new StringBuilder(256);
        GetClassNameW(hWnd, builder, builder.Capacity);
        return builder.ToString();
    }
}
