import { z } from 'zod';
import 'dotenv/config';
declare const EnvSchema: z.ZodObject<{
    OPENROUTER_API_KEY: z.ZodString;
    OPENROUTER_FAST_MODEL: z.ZodDefault<z.ZodString>;
    OPENROUTER_SMART_MODEL: z.ZodDefault<z.ZodString>;
    DATABASE_PATH: z.ZodDefault<z.ZodString>;
    LOG_LEVEL: z.ZodDefault<z.ZodEnum<["debug", "info", "warn", "error"]>>;
}, "strip", z.ZodTypeAny, {
    OPENROUTER_API_KEY: string;
    OPENROUTER_FAST_MODEL: string;
    OPENROUTER_SMART_MODEL: string;
    DATABASE_PATH: string;
    LOG_LEVEL: "debug" | "info" | "warn" | "error";
}, {
    OPENROUTER_API_KEY: string;
    OPENROUTER_FAST_MODEL?: string | undefined;
    OPENROUTER_SMART_MODEL?: string | undefined;
    DATABASE_PATH?: string | undefined;
    LOG_LEVEL?: "debug" | "info" | "warn" | "error" | undefined;
}>;
declare const PreferencesSchema: z.ZodObject<{
    personal: z.ZodObject<{
        full_name: z.ZodString;
        email: z.ZodString;
        phone: z.ZodString;
        location: z.ZodString;
        linkedin: z.ZodOptional<z.ZodString>;
        github: z.ZodOptional<z.ZodString>;
        portfolio: z.ZodOptional<z.ZodString>;
    }, "strip", z.ZodTypeAny, {
        full_name: string;
        email: string;
        phone: string;
        location: string;
        linkedin?: string | undefined;
        github?: string | undefined;
        portfolio?: string | undefined;
    }, {
        full_name: string;
        email: string;
        phone: string;
        location: string;
        linkedin?: string | undefined;
        github?: string | undefined;
        portfolio?: string | undefined;
    }>;
    work_authorization: z.ZodObject<{
        track: z.ZodEnum<["A", "B"]>;
        us: z.ZodOptional<z.ZodObject<{
            citizenship: z.ZodString;
            visa_status: z.ZodString;
            preferred_engagement: z.ZodEnum<["C2C", "1099", "B2B", "EOR"]>;
        }, "strip", z.ZodTypeAny, {
            citizenship: string;
            visa_status: string;
            preferred_engagement: "C2C" | "1099" | "B2B" | "EOR";
        }, {
            citizenship: string;
            visa_status: string;
            preferred_engagement: "C2C" | "1099" | "B2B" | "EOR";
        }>>;
        eu: z.ZodOptional<z.ZodObject<{
            citizenship: z.ZodString;
            visa_status: z.ZodString;
            company_type: z.ZodDefault<z.ZodString>;
            vat_id: z.ZodOptional<z.ZodString>;
        }, "strip", z.ZodTypeAny, {
            citizenship: string;
            visa_status: string;
            company_type: string;
            vat_id?: string | undefined;
        }, {
            citizenship: string;
            visa_status: string;
            company_type?: string | undefined;
            vat_id?: string | undefined;
        }>>;
    }, "strip", z.ZodTypeAny, {
        track: "A" | "B";
        us?: {
            citizenship: string;
            visa_status: string;
            preferred_engagement: "C2C" | "1099" | "B2B" | "EOR";
        } | undefined;
        eu?: {
            citizenship: string;
            visa_status: string;
            company_type: string;
            vat_id?: string | undefined;
        } | undefined;
    }, {
        track: "A" | "B";
        us?: {
            citizenship: string;
            visa_status: string;
            preferred_engagement: "C2C" | "1099" | "B2B" | "EOR";
        } | undefined;
        eu?: {
            citizenship: string;
            visa_status: string;
            company_type?: string | undefined;
            vat_id?: string | undefined;
        } | undefined;
    }>;
    job_preferences: z.ZodObject<{
        roles: z.ZodArray<z.ZodString, "many">;
        technologies: z.ZodArray<z.ZodString, "many">;
        locations: z.ZodArray<z.ZodString, "many">;
        salary_expectations: z.ZodObject<{
            track_a_usd_per_year: z.ZodOptional<z.ZodNumber>;
            track_b_eur_per_month: z.ZodOptional<z.ZodNumber>;
        }, "strip", z.ZodTypeAny, {
            track_a_usd_per_year?: number | undefined;
            track_b_eur_per_month?: number | undefined;
        }, {
            track_a_usd_per_year?: number | undefined;
            track_b_eur_per_month?: number | undefined;
        }>;
        employment_types: z.ZodArray<z.ZodEnum<["Full-time", "Contract", "Part-time", "Internship"]>, "many">;
        seniority: z.ZodEnum<["junior", "mid", "senior", "lead", "principal"]>;
    }, "strip", z.ZodTypeAny, {
        roles: string[];
        technologies: string[];
        locations: string[];
        salary_expectations: {
            track_a_usd_per_year?: number | undefined;
            track_b_eur_per_month?: number | undefined;
        };
        employment_types: ("Full-time" | "Contract" | "Part-time" | "Internship")[];
        seniority: "junior" | "mid" | "senior" | "lead" | "principal";
    }, {
        roles: string[];
        technologies: string[];
        locations: string[];
        salary_expectations: {
            track_a_usd_per_year?: number | undefined;
            track_b_eur_per_month?: number | undefined;
        };
        employment_types: ("Full-time" | "Contract" | "Part-time" | "Internship")[];
        seniority: "junior" | "mid" | "senior" | "lead" | "principal";
    }>;
    application: z.ZodObject<{
        cover_letter_template: z.ZodDefault<z.ZodString>;
        auto_apply: z.ZodDefault<z.ZodBoolean>;
        max_applications_per_day: z.ZodDefault<z.ZodNumber>;
        preferred_job_boards: z.ZodDefault<z.ZodArray<z.ZodString, "many">>;
    }, "strip", z.ZodTypeAny, {
        cover_letter_template: string;
        auto_apply: boolean;
        max_applications_per_day: number;
        preferred_job_boards: string[];
    }, {
        cover_letter_template?: string | undefined;
        auto_apply?: boolean | undefined;
        max_applications_per_day?: number | undefined;
        preferred_job_boards?: string[] | undefined;
    }>;
    llm: z.ZodObject<{
        fast_model: z.ZodDefault<z.ZodString>;
        smart_model: z.ZodDefault<z.ZodString>;
        temperature: z.ZodDefault<z.ZodNumber>;
        max_tokens: z.ZodDefault<z.ZodNumber>;
    }, "strip", z.ZodTypeAny, {
        fast_model: string;
        smart_model: string;
        temperature: number;
        max_tokens: number;
    }, {
        fast_model?: string | undefined;
        smart_model?: string | undefined;
        temperature?: number | undefined;
        max_tokens?: number | undefined;
    }>;
}, "strip", z.ZodTypeAny, {
    personal: {
        full_name: string;
        email: string;
        phone: string;
        location: string;
        linkedin?: string | undefined;
        github?: string | undefined;
        portfolio?: string | undefined;
    };
    work_authorization: {
        track: "A" | "B";
        us?: {
            citizenship: string;
            visa_status: string;
            preferred_engagement: "C2C" | "1099" | "B2B" | "EOR";
        } | undefined;
        eu?: {
            citizenship: string;
            visa_status: string;
            company_type: string;
            vat_id?: string | undefined;
        } | undefined;
    };
    job_preferences: {
        roles: string[];
        technologies: string[];
        locations: string[];
        salary_expectations: {
            track_a_usd_per_year?: number | undefined;
            track_b_eur_per_month?: number | undefined;
        };
        employment_types: ("Full-time" | "Contract" | "Part-time" | "Internship")[];
        seniority: "junior" | "mid" | "senior" | "lead" | "principal";
    };
    application: {
        cover_letter_template: string;
        auto_apply: boolean;
        max_applications_per_day: number;
        preferred_job_boards: string[];
    };
    llm: {
        fast_model: string;
        smart_model: string;
        temperature: number;
        max_tokens: number;
    };
}, {
    personal: {
        full_name: string;
        email: string;
        phone: string;
        location: string;
        linkedin?: string | undefined;
        github?: string | undefined;
        portfolio?: string | undefined;
    };
    work_authorization: {
        track: "A" | "B";
        us?: {
            citizenship: string;
            visa_status: string;
            preferred_engagement: "C2C" | "1099" | "B2B" | "EOR";
        } | undefined;
        eu?: {
            citizenship: string;
            visa_status: string;
            company_type?: string | undefined;
            vat_id?: string | undefined;
        } | undefined;
    };
    job_preferences: {
        roles: string[];
        technologies: string[];
        locations: string[];
        salary_expectations: {
            track_a_usd_per_year?: number | undefined;
            track_b_eur_per_month?: number | undefined;
        };
        employment_types: ("Full-time" | "Contract" | "Part-time" | "Internship")[];
        seniority: "junior" | "mid" | "senior" | "lead" | "principal";
    };
    application: {
        cover_letter_template?: string | undefined;
        auto_apply?: boolean | undefined;
        max_applications_per_day?: number | undefined;
        preferred_job_boards?: string[] | undefined;
    };
    llm: {
        fast_model?: string | undefined;
        smart_model?: string | undefined;
        temperature?: number | undefined;
        max_tokens?: number | undefined;
    };
}>;
export type EnvConfig = z.infer<typeof EnvSchema>;
export type PreferencesConfig = z.infer<typeof PreferencesSchema>;
export interface Config {
    env: EnvConfig;
    preferences: PreferencesConfig;
}
export declare function loadConfig(preferencesPath?: string): Config;
export declare function resetConfigCache(): void;
export declare function getConfig(): Config;
export {};
//# sourceMappingURL=config.d.ts.map