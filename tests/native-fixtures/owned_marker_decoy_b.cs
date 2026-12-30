// Held diagnostic-only fixed B decoy. Companion to the unchanged exact
// FixedOwnedTargetA and its local OwnPaintReceipt. The decoy is an independently
// owned live window with decisive wrong/decoy colors. Never select or capture it.
// No executable entry, process launch, window enumeration, own activation,
// topmost, global input, capture or output. Only its own STA paint receipt.
using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Threading;
using System.Windows.Forms;

namespace Manus.OwnedMarkerDiagnostic
{
    internal sealed class FixedOwnedDecoyB : Form
    {
        internal const string RoleTitle = "MANUS INSPECTION FIXTURE DECOY B";
        private static readonly Rectangle ExpectedClient = new Rectangle(0, 0, 640, 360);
        // Exact fixed opaque colors and local geometry from the pinned
        // standalone marker painter/oracle. There is no external image input.
        private static readonly Color AnchorMarkerColor = Color.FromArgb(37, 127, 211);
        private static readonly Color Decoy = Color.FromArgb(231, 61, 43);
        private static readonly Color Third = Color.FromArgb(146, 65, 203);
        private static readonly Color GenB = Color.FromArgb(26, 213, 191);

        private readonly int uiThread = Thread.CurrentThread.ManagedThreadId;
        private OwnPaintReceipt firstPaint;
        private bool retired;
        private bool taken;

        // Fixed decoy role only: no path, title, coordinate, parent, role,
        // provider, window handle, process identifier or callback arguments.
        internal FixedOwnedDecoyB()
        {
            AutoScaleMode = AutoScaleMode.None;
            ClientSize = ExpectedClient.Size;
            StartPosition = FormStartPosition.Manual;
            // Initial placement of our own window only. Later independent
            // host/dialog preflight must verify non-coverage or refuse.
            Location = new Point(24, 560);
            FormBorderStyle = FormBorderStyle.FixedSingle;
            BackColor = Color.White;
            MaximizeBox = false;
            MinimizeBox = false;
            TopMost = false;
            Text = RoleTitle;
        }

        protected override bool ShowWithoutActivation { get { return true; } }

        private bool OnOwnerThread()
        {
            return Thread.CurrentThread.ManagedThreadId == uiThread;
        }

        private bool OwnShapeReady()
        {
            // Only call on own UI thread. Do not make a handle if absent.
            return OnOwnerThread() && !retired && !IsDisposed && !Disposing
                && IsHandleCreated && Visible && Parent == null && !IsMdiChild
                && WindowState == FormWindowState.Normal && !TopMost
                && FormBorderStyle == FormBorderStyle.FixedSingle
                && String.Equals(Text, RoleTitle, StringComparison.Ordinal)
                && ClientRectangle == ExpectedClient && Handle != IntPtr.Zero;
        }

        private bool MatchesCurrent(OwnPaintReceipt receipt)
        {
            return receipt != null && OwnShapeReady()
                && receipt.ManagedUiThread == uiThread
                && receipt.OwnWindow == Handle
                && receipt.OwnOuterBounds == Bounds
                && receipt.OwnClientBounds == ClientRectangle;
        }

        private void RetireIfObserved()
        {
            // Normal initialization can change geometry before first paint.
            // Any later change invalidates this role's single paint epoch.
            if (firstPaint != null) retired = true;
        }

        protected override void OnHandleCreated(EventArgs e)
        {
            RetireIfObserved();
            base.OnHandleCreated(e);
        }

        protected override void OnHandleDestroyed(EventArgs e)
        {
            RetireIfObserved();
            base.OnHandleDestroyed(e);
        }

        protected override void OnLocationChanged(EventArgs e)
        {
            RetireIfObserved();
            base.OnLocationChanged(e);
        }

        protected override void OnSizeChanged(EventArgs e)
        {
            RetireIfObserved();
            base.OnSizeChanged(e);
        }

        protected override void OnVisibleChanged(EventArgs e)
        {
            RetireIfObserved();
            base.OnVisibleChanged(e);
        }

        protected override void OnTextChanged(EventArgs e)
        {
            RetireIfObserved();
            base.OnTextChanged(e);
        }

        protected override void OnParentChanged(EventArgs e)
        {
            RetireIfObserved();
            base.OnParentChanged(e);
        }

        protected override void OnStyleChanged(EventArgs e)
        {
            RetireIfObserved();
            base.OnStyleChanged(e);
        }

        protected override void WndProc(ref Message m)
        {
            // Observe own DPI-change notification only. Forward every
            // message unchanged; no message generation or input adapter.
            if (m.Msg == 0x02E0) RetireIfObserved(); // WM_DPICHANGED
            base.WndProc(ref m);
        }

        protected override void OnPaint(PaintEventArgs e)
        {
            if (!OnOwnerThread()) return;
            // This is a fixed disposable painter. Any managed drawing failure
            // leaves the test receipt unavailable; no raw exception data.
            try
            {
                base.OnPaint(e);
                if (!OwnShapeReady())
                {
                    RetireIfObserved();
                    return;
                }
                if (firstPaint != null && !MatchesCurrent(firstPaint))
                {
                    retired = true;
                    return;
                }

                IntPtr ownWindow = Handle;
                Rectangle ownOuter = Bounds;
                Rectangle ownClient = ClientRectangle;
                Graphics g = e.Graphics;
                GraphicsState saved = g.Save();
                bool fullOwnClip = false;
                try
                {
                    // Geometry is the fixture's own local client pixels.
                    // Refuse a nonidentity transform rather than converting
                    // to screen/DPI/global coordinates.
                    using (Matrix transform = g.Transform)
                    {
                        if (!transform.IsIdentity)
                        {
                            retired = true;
                            return;
                        }
                    }
                    g.PageUnit = GraphicsUnit.Pixel;
                    g.PageScale = 1.0f;
                    g.SmoothingMode = SmoothingMode.None;
                    g.CompositingMode = CompositingMode.SourceCopy;

                    // Both native Paint args and the locally observable
                    // Graphics region must include the full client before
                    // the first ready receipt. This is local paint evidence,
                    // not proof of composition or screen exposure.
                    using (Region clip = g.Clip)
                    using (Region missing = new Region(ownClient))
                    {
                        missing.Exclude(clip);
                        fullOwnClip = e.ClipRectangle.Contains(ownClient)
                            && g.VisibleClipBounds.Contains(new RectangleF(
                                ownClient.X, ownClient.Y, ownClient.Width, ownClient.Height))
                            && missing.IsEmpty(g);
                    }
                    PaintBlock(g, 64, 80, AnchorMarkerColor);
                    PaintBlock(g, 184, 80, Decoy);
                    PaintBlock(g, 64, 184, Third);
                    PaintBlock(g, 184, 184, GenB);
                    g.Flush(FlushIntention.Sync);
                }
                finally
                {
                    g.Restore(saved);
                }

                // The first qualified full paint and local flush actually
                // returned. There is no OnShown/label-only readiness and no
                // receipt before paint. The later selected-A WGC pixels must
                // independently exclude this separate decoy's colors.
                if (!OwnShapeReady() || Handle != ownWindow || Bounds != ownOuter
                    || ClientRectangle != ownClient)
                {
                    retired = true;
                    return;
                }
                if (firstPaint == null && fullOwnClip)
                {
                    firstPaint = new OwnPaintReceipt(ownWindow, uiThread, ownOuter, ownClient);
                }
            }
            catch (Exception)
            {
                retired = true;
            }
        }

        private static void PaintBlock(Graphics g, int x, int y, Color color)
        {
            using (var brush = new SolidBrush(color)) { g.FillRectangle(brush, x, y, 80, 64); }
        }

        // Called only by a future exact test-owned registrar on this UI
        // thread. The return is one-use and fixed to the actual own window.
        // Wrong-thread queries do not read Form state or mutate the receipt.
        internal bool TryTakeOwnPaint(out OwnPaintReceipt receipt)
        {
            receipt = null;
            if (!OnOwnerThread() || taken || retired || firstPaint == null) return false;
            if (!MatchesCurrent(firstPaint))
            {
                retired = true;
                return false;
            }
            taken = true;
            receipt = firstPaint;
            return true;
        }

        // This only checks the locally recorded paint identity after take.
        // It does not validate the external held process, actual DPI context,
        // selected modal, consent, capture, or current compositor output.
        internal bool StillMatchesOwnPaint(OwnPaintReceipt receipt)
        {
            if (!OnOwnerThread() || !taken || retired
                || !Object.ReferenceEquals(firstPaint, receipt)) return false;
            if (MatchesCurrent(receipt)) return true;
            retired = true;
            return false;
        }
    }
}
