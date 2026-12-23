// Isolated hosted-Windows QA only. No enumeration and no write method.
// keyring 2.3.x uses the target "{user}.{service}" and UTF-16LE blobs on Windows.
using System;
using System.Runtime.InteropServices;
using System.Text;

public static class ManusFixtureSlot {
    private const string Target = "ANTHROPIC_API_KEY.ai-agent-platform";
    private const uint Generic = 1;
    [StructLayout(LayoutKind.Sequential)]
    private struct Credential {
        public uint Flags, Type;
        public IntPtr TargetName, Comment;
        public System.Runtime.InteropServices.ComTypes.FILETIME LastWritten;
        public uint Size;
        public IntPtr Blob;
        public uint Persist, AttributeCount;
        public IntPtr Attributes, Alias, User;
    }
    [DllImport("advapi32.dll", EntryPoint="CredReadW", CharSet=CharSet.Unicode, SetLastError=true, ExactSpelling=true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool Read(string target, uint type, uint flags, out IntPtr result);
    [DllImport("advapi32.dll", EntryPoint="CredDeleteW", CharSet=CharSet.Unicode, SetLastError=true, ExactSpelling=true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool Delete(string target, uint type, uint flags);
    [DllImport("advapi32.dll")] private static extern void CredFree(IntPtr buffer);

    public static bool HasEntry() {
        IntPtr p;
        if (Read(Target, Generic, 0, out p)) { CredFree(p); return true; }
        if (Marshal.GetLastWin32Error() == 1168) return false;  // ERROR_NOT_FOUND
        throw new InvalidOperationException("OS credential lookup unavailable.");
    }
    // Only used AFTER checking an empty slot and submitting this test's unique synthetic value.
    public static bool IsFixture(string expected) {
        if (expected == null || !expected.StartsWith("not-a-real-key.manus-fixture.", StringComparison.Ordinal))
            throw new InvalidOperationException("Invalid synthetic fixture.");
        IntPtr p;
        if (!Read(Target, Generic, 0, out p)) {
            if (Marshal.GetLastWin32Error() == 1168) return false;
            throw new InvalidOperationException("OS credential lookup unavailable.");
        }
        byte[] wanted = Encoding.Unicode.GetBytes(expected);
        try {
            var v = (Credential)Marshal.PtrToStructure(p, typeof(Credential));
            if (v.Type != Generic || v.Size != wanted.Length || v.Blob == IntPtr.Zero ||
                Marshal.PtrToStringUni(v.TargetName) != Target ||
                Marshal.PtrToStringUni(v.User) != "ANTHROPIC_API_KEY") return false;
            for (int i=0; i<wanted.Length; i++) if (Marshal.ReadByte(v.Blob, i) != wanted[i]) return false;
            return true;
        } finally { Array.Clear(wanted,0,wanted.Length); CredFree(p); }
    }
    // Emergency cleanup on failure, never overwrite/delete a different credential.
    public static void DeleteOwnedFixture(string expected) {
        if (!HasEntry()) return;
        if (!IsFixture(expected)) throw new InvalidOperationException("Cleanup refused on mismatching slot.");
        if (!Delete(Target,Generic,0)) throw new InvalidOperationException("Fixture cleanup failed.");
    }
}
