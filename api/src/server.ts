import dotenv from "dotenv";
dotenv.config();

import app from "./app";
import config from "./config/config";
import { assertConfig } from "./config/validateConfig";
import { attachCollab } from "./collab/collabServer";
import { startAppWorker } from "./jobs/appWorker";
import { resyncAiSchedules } from "./services/aiScheduleService";
import { scheduleTodoReminders } from "./services/todoService";
import { startSemanticIndexing } from "./services/semanticService";
import { purgeExpiredTrash } from "./services/documentService";
import { migrateLegacySchedulerJobs } from "./services/schedulerService";

// Fail at startup with a clear message rather than with 500s on the first requests.
assertConfig("api", { jwt: true, encryption: true });

migrateLegacySchedulerJobs()
  .then((moved) => moved > 0 && console.log(`Moved ${moved} scheduler job(s) to BullMQ job schedulers.`))
  .catch((error) => console.error("Could not migrate the scheduler jobs:", error));

// Pages trashed more than 30 days ago are deleted for good, at startup and every 6 hours.
const purgeTrash = () =>
  purgeExpiredTrash()
    .then((purged) => purged > 0 && console.log(`Deleted ${purged} page(s) from the trash for good.`))
    .catch((error) => console.error("Could not purge the trash:", error));
void purgeTrash();
setInterval(purgeTrash, 6 * 60 * 60 * 1000).unref();

// Alerts, notifications, reminders and scheduled assistant runs (queue "app").
startAppWorker();
resyncAiSchedules().catch((error) => console.error("Could not resync the scheduled assistant runs:", error));
scheduleTodoReminders().catch((error) => console.error("Could not schedule the to-do reminders:", error));
startSemanticIndexing();

const server = app.listen(config.port, () => {
  console.log(`Server running on port ${config.port}`);
});
// Real-time editing of text pages (WebSocket /api/collab/:id).
attachCollab(server);
