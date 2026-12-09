import { collectorRegistry } from "./registry.js";
import { WorkdayCollector } from "./builtin/workday.js";
import { BankCareersCollector } from "./builtin/bank-careers.js";
import { IndeedCollector } from "./builtin/indeed.js";
import { LinkedInCollector } from "./builtin/linkedin.js";
import { AiTechCareersCollector } from "./builtin/ai-tech-careers.js";
import { EnterpriseCareersCollector } from "./builtin/enterprise-careers.js";
import { LawFirmCareersCollector } from "./builtin/lawfirm-careers.js";
import { JobBoardsCollector } from "./builtin/job-boards.js";
import { GreenhouseCareersCollector } from "./builtin/greenhouse-careers.js";
import { AdditionalCareersCollector } from "./builtin/additional-careers.js";
import { AvatureCareersCollector } from "./builtin/avature-careers.js";
import { ICIMSCareersCollector } from "./builtin/icims-careers.js";
import { PhenomCareersCollector } from "./builtin/phenom-careers.js";

/** Register every built-in collector with the singleton registry. */
export function registerBuiltinCollectors(): void {
collectorRegistry.register(new WorkdayCollector());
collectorRegistry.register(new BankCareersCollector());
collectorRegistry.register(new IndeedCollector());
collectorRegistry.register(new LinkedInCollector());
collectorRegistry.register(new AiTechCareersCollector());
collectorRegistry.register(new EnterpriseCareersCollector());
collectorRegistry.register(new LawFirmCareersCollector());
collectorRegistry.register(new JobBoardsCollector());
collectorRegistry.register(new GreenhouseCareersCollector());
collectorRegistry.register(new AdditionalCareersCollector());
collectorRegistry.register(new AvatureCareersCollector());
collectorRegistry.register(new ICIMSCareersCollector());
collectorRegistry.register(new PhenomCareersCollector());
}

// Re-export for convenience
export { collectorRegistry } from "./registry.js";
export type { IJobCollector, RawJobPosting } from "./interface.js";
export { WorkdayCollector } from "./builtin/workday.js";
export { BankCareersCollector } from "./builtin/bank-careers.js";
export { IndeedCollector } from "./builtin/indeed.js";
export { LinkedInCollector } from "./builtin/linkedin.js";
export { AiTechCareersCollector } from "./builtin/ai-tech-careers.js";
export { EnterpriseCareersCollector } from "./builtin/enterprise-careers.js";
export { LawFirmCareersCollector } from "./builtin/lawfirm-careers.js";
export { JobBoardsCollector } from "./builtin/job-boards.js";
export { GreenhouseCareersCollector } from "./builtin/greenhouse-careers.js";
export { AdditionalCareersCollector } from "./builtin/additional-careers.js";
export { AvatureCareersCollector } from "./builtin/avature-careers.js";
export { ICIMSCareersCollector } from "./builtin/icims-careers.js";
export { PhenomCareersCollector } from "./builtin/phenom-careers.js";
