using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using System.Text;

internal static class WindowDump
{
    private delegate bool EnumProc(IntPtr hWnd, IntPtr lParam);

    [DllImport("user32.dll")]
    private static extern bool EnumWindows(EnumProc callback, IntPtr lParam);

    [DllImport("user32.dll")]
    private static extern bool EnumChildWindows(IntPtr parent, EnumProc callback, IntPtr lParam);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetWindowTextW(IntPtr hWnd, StringBuilder text, int count);

    [DllImport("user32.dll")]
    private static extern int GetWindowTextLengthW(IntPtr hWnd);

    [DllImport("user32.dll")]
    private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint pid);

    [DllImport("user32.dll")]
    private static extern bool IsWindowVisible(IntPtr hWnd);

    private static int _target;

    private static void Main(string[] args)
    {
        _target = int.Parse(args[0]);
        List<IntPtr> found = new List<IntPtr>();
        EnumWindows(delegate(IntPtr hWnd, IntPtr lParam)
        {
            uint pid;
            GetWindowThreadProcessId(hWnd, out pid);
            if (pid == (uint)_target) found.Add(hWnd);
            return true;
        }, IntPtr.Zero);

        Console.WriteLine("windows: " + found.Count);
        foreach (IntPtr hWnd in found)
        {
            Console.WriteLine("TOP visible=" + IsWindowVisible(hWnd) + " '" + Text(hWnd) + "'");
            EnumChildWindows(hWnd, delegate(IntPtr child, IntPtr lParam)
            {
                string text = Text(child);
                if (text.Length > 0) Console.WriteLine("   CHILD '" + text + "' visible=" + IsWindowVisible(child));
                return true;
            }, IntPtr.Zero);
        }
    }

    private static string Text(IntPtr hWnd)
    {
        int length = GetWindowTextLengthW(hWnd);
        StringBuilder builder = new StringBuilder(length + 2);
        GetWindowTextW(hWnd, builder, builder.Capacity);
        return builder.ToString();
    }
}
