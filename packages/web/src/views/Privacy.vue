<script lang="ts">
export default { name: 'PrivacyView' }
</script>

<script setup lang="ts">
import { DELETION_WAIT_DAYS } from '@season-sprint/shared'
</script>

<template>
  <div class="privacy-page">
    <header class="privacy-page-head">
      <h1>Privacy Policy</h1>
      <router-link class="btn-ghost back-link" to="/">Back</router-link>
    </header>

    <p class="updated">Last updated: December 31, 2026</p>

    <section class="privacy-card">
      <p>
        Season Sprint ("the app") is an independent, fan-made tracker for THE FINALS season leaderboard progress. It is
        not affiliated with or endorsed by Embark Studios. This page explains what data the app collects and how it's
        used, on the website and in the retired Android and iPhone apps.
      </p>

      <h2 class="card-title">Information we collect</h2>
      <ul>
        <li>
          <strong>Account information.</strong> When you sign in, our authentication provider, Clerk, collects your
          email address to send you one-time codes and to maintain your session. You can also sign in with a password.
          Clerk handles it, and we never see it. We store your email and, optionally, a display name against your
          account.
        </li>
        <li>
          <strong>Season records you enter.</strong> The dates and point totals you log to track your season progress,
          plus which mode (World Tour / Ranked) they belong to.
        </li>
        <li><strong>Your goal.</strong> The rank you pick as your goal in each mode.</li>
        <li>
          <strong>API keys.</strong> If you generate an API key for programmatic access, we store a hashed version of it
          — never the key itself in plain text.
        </li>
      </ul>
      <p>
        We do not use advertising, crash-reporting or outside analytics services of any kind, and we do not collect
        device identifiers, location data, or contacts.
      </p>

      <h2 id="screen-tracker" class="card-title">Screen tracker (web, optional)</h2>
      <p>
        If you turn on the web app's screen tracker, your browser asks you to share a screen. The app reads your score
        from that screen inside your browser, on your own computer. The shared screen is never recorded, stored,
        uploaded or sent to us or anyone else. Only the score it reads is saved, as a season record, exactly as if you
        had entered it yourself. Sharing stops when you press Stop, use your browser's "Stop sharing" control, or close
        the tab.
      </p>
      <p>
        <strong>Badge pictures (off unless you turn them on).</strong> The tracker card has an option to share badge
        pictures to help improve badge reading. Only if you turn it on, the tracker sends us a small picture of your
        World Tour or ranked badge (about 96×137 pixels, nothing else from your screen), what the tracker read from it,
        the badge you picked when it asked, your capture resolution and a random ID for that tracking session. They're
        linked to your account, seen only by the developer, and used only to measure and improve badge reading. Turn the
        option off at any time, and use "Delete my shared pictures" in the same card to delete everything you've shared.
        They're also deleted with your account.
      </p>

      <h2 class="card-title">How your data is used</h2>
      <p>
        Your email identifies your account and lets you sign back in. Your season records are used to show you your own
        points graph and pace projections. They're never shown to other users.
      </p>
      <p>
        We also count how Season Sprint is used, such as how many people saved a score this week, or how many play
        Ranked. We make these counts ourselves from what's already saved, and look only at the totals, without names,
        email addresses or anything else that says who you are. Only the developer sees them.
      </p>

      <h2 class="card-title">Where your data is stored</h2>
      <p>
        We use two hosting providers. <strong>Render</strong> delivers the website's pages and files.
        <strong>Cloudflare</strong> runs the part that saves and loads your data (Cloudflare Workers), and stores your
        account, season records and goals in a database (Cloudflare D1). Both handle your IP address when you use the
        app, and may keep standard infrastructure request logs (e.g. IP address and timestamp of requests) independent
        of anything the app itself stores. Render doesn't receive the data saved to your account. Live sync between your
        devices uses a WebSocket connection that relays updates in real time and does not log message contents.
      </p>

      <h2 class="card-title">Third parties</h2>
      <p>
        We use <strong>Clerk</strong> for authentication. Clerk processes your email address on our behalf under its own
        privacy policy, available at
        <a href="https://clerk.com/privacy" target="_blank" rel="noopener noreferrer">clerk.com/privacy</a>. Our hosting
        providers, <strong>Cloudflare</strong> and <strong>Render</strong>, are described above.
      </p>
      <p>
        <strong>Resend</strong> sends our emails about deleting your account: when you ask for it, and when it's done.
        It receives your email address and that message for this, under its own privacy policy, available at
        <a href="https://resend.com/legal/privacy-policy" target="_blank" rel="noopener noreferrer"
          >resend.com/legal/privacy-policy</a
        >. We also use it to alert ourselves when deletions need attention; those emails contain no personal data. We
        send no other emails through it. Resend keeps each email, with your address and whether it was delivered, for 30
        days, and its backups for up to 7 days more. We do not sell or share your data with any other third party.
      </p>

      <h2 id="data-deletion" class="card-title">Data deletion</h2>
      <p>
        You can delete individual season records at any time from within Season Sprint — open a record and choose
        delete.
      </p>
      <p> To delete your Season Sprint account and all associated data entirely: </p>
      <ol>
        <li>
          Sign in and fill in the
          <router-link to="/delete-account">account deletion form</router-link>
          — signing in confirms that it's really you. Can't sign in anymore? Email
          <a href="mailto:larthur.creations@gmail.com">larthur.creations@gmail.com</a>
          directly and we'll verify it's your account first.
        </li>
        <li>
          Your account is permanently deleted {{ DELETION_WAIT_DAYS }} days later, with your email, season records,
          goals, API keys, and shared badge pictures. Until then you can keep using it, and cancel the deletion.
        </li>
      </ol>
      <p>
        For up to 2 days after that, we keep the ID that Clerk gave your account and when it was deleted, so that a
        browser that's still signed in can't make the account again. That ID can also be in our server's logs, which
        Cloudflare keeps for up to 7 days.
      </p>
      <p>
        Backups of our database can still hold your data for up to 30 days after it's deleted. We only use them to
        repair the database if something goes wrong.
      </p>
      <p>
        Standard infrastructure request logs kept by our hosting providers, Cloudflare and Render (e.g. IP address and
        timestamp of requests — see "Where your data is stored" above), are not covered by this process and age out per
        their own retention policies, independent of your account.
      </p>
      <p>
        The same goes for the emails we sent you about the deletion: Resend still has them, with your address, for up to
        37 days after sending them (see "Third parties" above). We can't have them removed sooner.
      </p>

      <h2 class="card-title">Children's privacy</h2>
      <p> Season Sprint is not directed at children under 13, and we do not knowingly collect data from them. </p>

      <h2 class="card-title">Contact</h2>
      <p>
        Questions about this policy or your data? Reach out at
        <a href="mailto:larthur.creations@gmail.com">larthur.creations@gmail.com</a>.
      </p>
    </section>
  </div>
</template>

<style scoped>
.privacy-page {
  width: min(720px, 100%);
  margin: 0 auto;
  display: grid;
  gap: 20px;
  text-align: left;
}

.privacy-page-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}

.privacy-page-head h1 {
  margin: 0;
  font-size: clamp(20px, 5vw, 28px);
  font-weight: 900;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--text-strong);
}

.back-link {
  text-decoration: none;
}

.updated {
  margin: -8px 0 0;
  font-size: 12px;
  color: var(--muted);
}

.privacy-card {
  background: var(--surface);
  border: 1px solid color-mix(in oklab, var(--primary) 20%, var(--surface));
  border-radius: 12px;
  box-shadow: 0 10px 30px rgba(0, 0, 0, 0.35);
  padding: 20px 24px;
}

.privacy-card .card-title {
  margin: 24px 0 8px;
  font-size: 14px;
  font-weight: 800;
  letter-spacing: 0.04em;
  text-transform: uppercase;
  color: var(--text-strong);
  /* So a direct link to #data-deletion doesn't land the heading underneath
     the sticky header bar. */
  scroll-margin-top: 80px;
}
.privacy-card .card-title:first-child {
  margin-top: 0;
}

.privacy-card p {
  margin: 0 0 8px;
  color: var(--text);
  line-height: 1.5;
}
.privacy-card p:last-child {
  margin-bottom: 0;
}

.privacy-card ul,
.privacy-card ol {
  margin: 0 0 8px;
  padding-left: 20px;
  color: var(--text);
  line-height: 1.5;
}

.privacy-card a {
  color: var(--primary);
}
</style>
