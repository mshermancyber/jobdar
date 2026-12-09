// AI service layer - barrel export

export { deepseekChat } from "./deepseek-client";
export type { ChatMessage } from "./deepseek-client";
export { parseResume } from "./resume-parser";
export type { ParsedResume, Skill, Experience } from "./resume-parser";
export { triageJobMatch, toSkillProfile } from "./job-triage";
export type { SkillProfile, JobPosting, TriageResult } from "./job-triage";
