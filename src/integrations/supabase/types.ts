export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.5";
  };
  graphql_public: {
    Tables: {
      [_ in never]: never;
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      graphql: {
        Args: {
          extensions?: Json;
          operationName?: string;
          query?: string;
          variables?: Json;
        };
        Returns: Json;
      };
    };
    Enums: {
      [_ in never]: never;
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
  public: {
    Tables: {
      account_deletions: {
        Row: {
          banned_until_before: string | null;
          deleted_at: string;
          deleted_by: string | null;
          deleted_by_email: string | null;
          email: string | null;
          purge_after: string;
          user_id: string;
        };
        Insert: {
          banned_until_before?: string | null;
          deleted_at?: string;
          deleted_by?: string | null;
          deleted_by_email?: string | null;
          email?: string | null;
          purge_after: string;
          user_id: string;
        };
        Update: {
          banned_until_before?: string | null;
          deleted_at?: string;
          deleted_by?: string | null;
          deleted_by_email?: string | null;
          email?: string | null;
          purge_after?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      agent_limits: {
        Row: {
          agent_id: string;
          auto_disable_on_limit: boolean;
          created_at: string;
          id: string;
          max_spend_per_day_usd: number;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          agent_id: string;
          auto_disable_on_limit?: boolean;
          created_at?: string;
          id?: string;
          max_spend_per_day_usd?: number;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          agent_id?: string;
          auto_disable_on_limit?: boolean;
          created_at?: string;
          id?: string;
          max_spend_per_day_usd?: number;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      agent_memory_config: {
        Row: {
          agent_id: string;
          chat_retention_days: number;
          created_at: string;
          ltm_auto_extract: boolean;
          ltm_enabled: boolean;
          ltm_max_items: number;
          ltm_recall_top_k: number;
          stm_enabled: boolean;
          stm_summarize: boolean;
          stm_summary_model: string | null;
          stm_window_messages: number;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          agent_id: string;
          chat_retention_days?: number;
          created_at?: string;
          ltm_auto_extract?: boolean;
          ltm_enabled?: boolean;
          ltm_max_items?: number;
          ltm_recall_top_k?: number;
          stm_enabled?: boolean;
          stm_summarize?: boolean;
          stm_summary_model?: string | null;
          stm_window_messages?: number;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          agent_id?: string;
          chat_retention_days?: number;
          created_at?: string;
          ltm_auto_extract?: boolean;
          ltm_enabled?: boolean;
          ltm_max_items?: number;
          ltm_recall_top_k?: number;
          stm_enabled?: boolean;
          stm_summarize?: boolean;
          stm_summary_model?: string | null;
          stm_window_messages?: number;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      agent_memory_items: {
        Row: {
          agent_id: string;
          content: string;
          conversation_id: string | null;
          created_at: string;
          expires_at: string | null;
          id: string;
          keywords: string[];
          kind: string;
          last_used_at: string | null;
          score: number;
          usage_count: number;
          user_id: string;
        };
        Insert: {
          agent_id: string;
          content: string;
          conversation_id?: string | null;
          created_at?: string;
          expires_at?: string | null;
          id?: string;
          keywords?: string[];
          kind?: string;
          last_used_at?: string | null;
          score?: number;
          usage_count?: number;
          user_id: string;
        };
        Update: {
          agent_id?: string;
          content?: string;
          conversation_id?: string | null;
          created_at?: string;
          expires_at?: string | null;
          id?: string;
          keywords?: string[];
          kind?: string;
          last_used_at?: string | null;
          score?: number;
          usage_count?: number;
          user_id?: string;
        };
        Relationships: [];
      };
      agent_skills: {
        Row: {
          body: string;
          created_at: string;
          description: string | null;
          id: string;
          name: string;
          tags: string[];
          updated_at: string;
          user_id: string;
        };
        Insert: {
          body?: string;
          created_at?: string;
          description?: string | null;
          id?: string;
          name: string;
          tags?: string[];
          updated_at?: string;
          user_id: string;
        };
        Update: {
          body?: string;
          created_at?: string;
          description?: string | null;
          id?: string;
          name?: string;
          tags?: string[];
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      agent_versions: {
        Row: {
          agent_id: string;
          config: Json;
          created_at: string;
          id: string;
          kind: string;
          label: string;
          user_id: string;
        };
        Insert: {
          agent_id: string;
          config?: Json;
          created_at?: string;
          id?: string;
          kind?: string;
          label?: string;
          user_id: string;
        };
        Update: {
          agent_id?: string;
          config?: Json;
          created_at?: string;
          id?: string;
          kind?: string;
          label?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "agent_versions_agent_id_fkey";
            columns: ["agent_id"];
            isOneToOne: false;
            referencedRelation: "agents";
            referencedColumns: ["id"];
          },
        ];
      };
      agents: {
        Row: {
          created_at: string;
          description: string | null;
          id: string;
          is_active: boolean;
          knowledge_base_id: string | null;
          llm_model: string;
          llm_provider: string;
          max_tokens: number;
          n8n_webhook_url: string | null;
          name: string;
          system_prompt: string | null;
          temperature: number;
          tools: Json;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          description?: string | null;
          id?: string;
          is_active?: boolean;
          knowledge_base_id?: string | null;
          llm_model?: string;
          llm_provider?: string;
          max_tokens?: number;
          n8n_webhook_url?: string | null;
          name: string;
          system_prompt?: string | null;
          temperature?: number;
          tools?: Json;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          description?: string | null;
          id?: string;
          is_active?: boolean;
          knowledge_base_id?: string | null;
          llm_model?: string;
          llm_provider?: string;
          max_tokens?: number;
          n8n_webhook_url?: string | null;
          name?: string;
          system_prompt?: string | null;
          temperature?: number;
          tools?: Json;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "agents_knowledge_base_fk";
            columns: ["knowledge_base_id"];
            isOneToOne: false;
            referencedRelation: "knowledge_bases";
            referencedColumns: ["id"];
          },
        ];
      };
      ai_analyst_schedules: {
        Row: {
          at_hour: number;
          cadence: string;
          created_at: string;
          email_report: boolean;
          enabled: boolean;
          id: string;
          last_error: string | null;
          last_run_at: string | null;
          last_status: string | null;
          next_run_at: string;
          thread_id: string;
          user_id: string;
          weekday: number;
        };
        Insert: {
          at_hour?: number;
          cadence?: string;
          created_at?: string;
          email_report?: boolean;
          enabled?: boolean;
          id?: string;
          last_error?: string | null;
          last_run_at?: string | null;
          last_status?: string | null;
          next_run_at?: string;
          thread_id: string;
          user_id: string;
          weekday?: number;
        };
        Update: {
          at_hour?: number;
          cadence?: string;
          created_at?: string;
          email_report?: boolean;
          enabled?: boolean;
          id?: string;
          last_error?: string | null;
          last_run_at?: string | null;
          last_status?: string | null;
          next_run_at?: string;
          thread_id?: string;
          user_id?: string;
          weekday?: number;
        };
        Relationships: [
          {
            foreignKeyName: "ai_analyst_schedules_thread_id_fkey";
            columns: ["thread_id"];
            isOneToOne: true;
            referencedRelation: "ai_analyst_threads";
            referencedColumns: ["id"];
          },
        ];
      };
      ai_analyst_threads: {
        Row: {
          analyst_id: string;
          created_at: string;
          id: string;
          title: string;
          turns: Json;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          analyst_id: string;
          created_at?: string;
          id?: string;
          title?: string;
          turns?: Json;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          analyst_id?: string;
          created_at?: string;
          id?: string;
          title?: string;
          turns?: Json;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "ai_analyst_threads_analyst_id_fkey";
            columns: ["analyst_id"];
            isOneToOne: false;
            referencedRelation: "ai_analysts";
            referencedColumns: ["id"];
          },
        ];
      };
      ai_analysts: {
        Row: {
          created_at: string;
          id: string;
          ml_model_names: string[] | null;
          model: string;
          name: string;
          source: Json;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          id?: string;
          ml_model_names?: string[] | null;
          model: string;
          name: string;
          source: Json;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          ml_model_names?: string[] | null;
          model?: string;
          name?: string;
          source?: Json;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      ai_function_cache: {
        Row: {
          answer: string | null;
          created_at: string;
          expires_at: string;
          fn: string;
          key: string;
          model: string;
          user_id: string;
        };
        Insert: {
          answer?: string | null;
          created_at?: string;
          expires_at: string;
          fn: string;
          key: string;
          model: string;
          user_id: string;
        };
        Update: {
          answer?: string | null;
          created_at?: string;
          expires_at?: string;
          fn?: string;
          key?: string;
          model?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      approvals: {
        Row: {
          action_title: string;
          action_type: string;
          agent_avatar: string | null;
          agent_id: string | null;
          agent_name: string;
          approver_group_ids: string[];
          approver_user_ids: string[];
          created_at: string;
          decided_at: string | null;
          decided_by: string | null;
          description: string | null;
          id: string;
          notified_at: string | null;
          payload: Json;
          resumed_at: string | null;
          risk_level: string;
          status: string;
          swarm_run_id: string | null;
          user_id: string;
        };
        Insert: {
          action_title: string;
          action_type: string;
          agent_avatar?: string | null;
          agent_id?: string | null;
          agent_name: string;
          approver_group_ids?: string[];
          approver_user_ids?: string[];
          created_at?: string;
          decided_at?: string | null;
          decided_by?: string | null;
          description?: string | null;
          id?: string;
          notified_at?: string | null;
          payload?: Json;
          resumed_at?: string | null;
          risk_level?: string;
          status?: string;
          swarm_run_id?: string | null;
          user_id: string;
        };
        Update: {
          action_title?: string;
          action_type?: string;
          agent_avatar?: string | null;
          agent_id?: string | null;
          agent_name?: string;
          approver_group_ids?: string[];
          approver_user_ids?: string[];
          created_at?: string;
          decided_at?: string | null;
          decided_by?: string | null;
          description?: string | null;
          id?: string;
          notified_at?: string | null;
          payload?: Json;
          resumed_at?: string | null;
          risk_level?: string;
          status?: string;
          swarm_run_id?: string | null;
          user_id?: string;
        };
        Relationships: [];
      };
      audit_client_actions: {
        Row: {
          action: string;
        };
        Insert: {
          action: string;
        };
        Update: {
          action?: string;
        };
        Relationships: [];
      };
      audit_events: {
        Row: {
          action: string;
          actor_email: string | null;
          chain_hash: string | null;
          chain_seq: number | null;
          created_at: string;
          decision_id: string | null;
          detail: Json;
          id: string;
          resource_id: string | null;
          resource_name: string | null;
          resource_type: string | null;
          user_id: string | null;
        };
        Insert: {
          action: string;
          actor_email?: string | null;
          chain_hash?: string | null;
          chain_seq?: number | null;
          created_at?: string;
          decision_id?: string | null;
          detail?: Json;
          id?: string;
          resource_id?: string | null;
          resource_name?: string | null;
          resource_type?: string | null;
          user_id?: string | null;
        };
        Update: {
          action?: string;
          actor_email?: string | null;
          chain_hash?: string | null;
          chain_seq?: number | null;
          created_at?: string;
          decision_id?: string | null;
          detail?: Json;
          id?: string;
          resource_id?: string | null;
          resource_name?: string | null;
          resource_type?: string | null;
          user_id?: string | null;
        };
        Relationships: [];
      };
      bi_alerts: {
        Row: {
          aggregation: string;
          basis: string;
          column_name: string;
          created_at: string;
          dashboard_id: string;
          email_enabled: boolean;
          horizon: number | null;
          id: string;
          is_active: boolean;
          label: string;
          last_checked_at: string | null;
          last_state: string;
          last_value: number | null;
          operator: string;
          threshold: number;
          user_id: string;
          widget_id: string;
        };
        Insert: {
          aggregation?: string;
          basis?: string;
          column_name?: string;
          created_at?: string;
          dashboard_id: string;
          email_enabled?: boolean;
          horizon?: number | null;
          id?: string;
          is_active?: boolean;
          label?: string;
          last_checked_at?: string | null;
          last_state?: string;
          last_value?: number | null;
          operator: string;
          threshold?: number;
          user_id: string;
          widget_id: string;
        };
        Update: {
          aggregation?: string;
          basis?: string;
          column_name?: string;
          created_at?: string;
          dashboard_id?: string;
          email_enabled?: boolean;
          horizon?: number | null;
          id?: string;
          is_active?: boolean;
          label?: string;
          last_checked_at?: string | null;
          last_state?: string;
          last_value?: number | null;
          operator?: string;
          threshold?: number;
          user_id?: string;
          widget_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "bi_alerts_dashboard_id_fkey";
            columns: ["dashboard_id"];
            isOneToOne: false;
            referencedRelation: "bi_dashboards";
            referencedColumns: ["id"];
          },
        ];
      };
      bi_dashboard_versions: {
        Row: {
          created_at: string;
          dashboard_id: string;
          filters: Json;
          id: string;
          label: string | null;
          layout: Json;
          name: string;
          pages: Json;
          theme: Json;
          user_id: string;
          widgets: Json;
        };
        Insert: {
          created_at?: string;
          dashboard_id: string;
          filters?: Json;
          id?: string;
          label?: string | null;
          layout: Json;
          name: string;
          pages?: Json;
          theme?: Json;
          user_id: string;
          widgets: Json;
        };
        Update: {
          created_at?: string;
          dashboard_id?: string;
          filters?: Json;
          id?: string;
          label?: string | null;
          layout?: Json;
          name?: string;
          pages?: Json;
          theme?: Json;
          user_id?: string;
          widgets?: Json;
        };
        Relationships: [
          {
            foreignKeyName: "bi_dashboard_versions_dashboard_id_fkey";
            columns: ["dashboard_id"];
            isOneToOne: false;
            referencedRelation: "bi_dashboards";
            referencedColumns: ["id"];
          },
        ];
      };
      // 20261118000000 (R509): what each scheduled report delivery did. Written
      // by the server only; owners read their own.
      bi_report_deliveries: {
        Row: {
          bytes: number | null;
          dashboard_id: string | null;
          detail: string | null;
          id: string;
          pages: number | null;
          ran_at: string;
          recipients: number;
          report_id: string | null;
          schedule_id: string | null;
          status: string;
          trigger: string;
          user_id: string;
        };
        Insert: {
          bytes?: number | null;
          dashboard_id?: string | null;
          detail?: string | null;
          id?: string;
          pages?: number | null;
          ran_at?: string;
          recipients?: number;
          report_id?: string | null;
          schedule_id?: string | null;
          status: string;
          trigger: string;
          user_id: string;
        };
        Update: {
          bytes?: number | null;
          dashboard_id?: string | null;
          detail?: string | null;
          id?: string;
          pages?: number | null;
          ran_at?: string;
          recipients?: number;
          report_id?: string | null;
          schedule_id?: string | null;
          status?: string;
          trigger?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      // 20261118000000 (R509): a report sent as a PDF on a schedule. Written
      // through server functions only (the recipient policy is the server's).
      bi_report_schedules: {
        Row: {
          at_hour: number;
          cadence: string;
          created_at: string;
          dashboard_id: string | null;
          enabled: boolean;
          id: string;
          last_error: string | null;
          last_run_at: string | null;
          last_status: string | null;
          message: string;
          month_day: number;
          name: string;
          next_run_at: string;
          pages: string[];
          param_values: Json;
          recipients: string[];
          report_id: string | null;
          skip_empty: boolean;
          subject: string;
          timezone: string;
          updated_at: string;
          user_id: string;
          weekday: number;
        };
        Insert: {
          at_hour?: number;
          cadence?: string;
          created_at?: string;
          dashboard_id?: string | null;
          enabled?: boolean;
          id?: string;
          last_error?: string | null;
          last_run_at?: string | null;
          last_status?: string | null;
          message?: string;
          month_day?: number;
          name: string;
          next_run_at: string;
          pages?: string[];
          param_values?: Json;
          recipients: string[];
          report_id?: string | null;
          skip_empty?: boolean;
          subject?: string;
          timezone?: string;
          updated_at?: string;
          user_id: string;
          weekday?: number;
        };
        Update: {
          at_hour?: number;
          cadence?: string;
          created_at?: string;
          dashboard_id?: string | null;
          enabled?: boolean;
          id?: string;
          last_error?: string | null;
          last_run_at?: string | null;
          last_status?: string | null;
          message?: string;
          month_day?: number;
          name?: string;
          next_run_at?: string;
          pages?: string[];
          param_values?: Json;
          recipients?: string[];
          report_id?: string | null;
          skip_empty?: boolean;
          subject?: string;
          timezone?: string;
          updated_at?: string;
          user_id?: string;
          weekday?: number;
        };
        Relationships: [];
      };
      bi_reports: {
        Row: {
          blocks: Json;
          created_at: string;
          description: string | null;
          footer: Json;
          header: Json;
          id: string;
          name: string;
          page: Json;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          blocks?: Json;
          created_at?: string;
          description?: string | null;
          footer?: Json;
          header?: Json;
          id?: string;
          name: string;
          page?: Json;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          blocks?: Json;
          created_at?: string;
          description?: string | null;
          footer?: Json;
          header?: Json;
          id?: string;
          name?: string;
          page?: Json;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      ontologies: {
        Row: {
          created_at: string;
          description: string | null;
          health: Json | null;
          id: string;
          name: string;
          published_version: number | null;
          revision: number;
          sample_schema: string | null;
          spec: Json;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          description?: string | null;
          health?: Json | null;
          id?: string;
          name: string;
          published_version?: number | null;
          revision?: number;
          sample_schema?: string | null;
          spec: Json;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          description?: string | null;
          health?: Json | null;
          id?: string;
          name?: string;
          published_version?: number | null;
          revision?: number;
          sample_schema?: string | null;
          spec?: Json;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      ontology_actions: {
        Row: {
          action_name: string;
          after: Json | null;
          before: Json | null;
          created_at: string;
          decided_at: string | null;
          decided_by: string | null;
          decision_note: string | null;
          error: string | null;
          id: string;
          object_key: Json | null;
          object_type: string;
          ontology_id: string;
          params: Json;
          requested_by: string | null;
          status: string;
          via: string;
        };
        Insert: {
          action_name: string;
          after?: Json | null;
          before?: Json | null;
          created_at?: string;
          decided_at?: string | null;
          decided_by?: string | null;
          decision_note?: string | null;
          error?: string | null;
          id?: string;
          object_key?: Json | null;
          object_type: string;
          ontology_id: string;
          params?: Json;
          requested_by?: string | null;
          status: string;
          via?: string;
        };
        Update: {
          action_name?: string;
          after?: Json | null;
          before?: Json | null;
          created_at?: string;
          decided_at?: string | null;
          decided_by?: string | null;
          decision_note?: string | null;
          error?: string | null;
          id?: string;
          object_key?: Json | null;
          object_type?: string;
          ontology_id?: string;
          params?: Json;
          requested_by?: string | null;
          status?: string;
          via?: string;
        };
        Relationships: [
          {
            foreignKeyName: "ontology_actions_ontology_id_fkey";
            columns: ["ontology_id"];
            isOneToOne: false;
            referencedRelation: "ontologies";
            referencedColumns: ["id"];
          },
        ];
      };
      ontology_proposals: {
        Row: {
          author_id: string | null;
          base_revision: number;
          created_at: string;
          decided_at: string | null;
          decided_by: string | null;
          decision_note: string | null;
          id: string;
          note: string | null;
          ontology_id: string;
          spec: Json;
          status: string;
          title: string;
        };
        Insert: {
          author_id?: string | null;
          base_revision: number;
          created_at?: string;
          decided_at?: string | null;
          decided_by?: string | null;
          decision_note?: string | null;
          id?: string;
          note?: string | null;
          ontology_id: string;
          spec: Json;
          status?: string;
          title: string;
        };
        Update: {
          author_id?: string | null;
          base_revision?: number;
          created_at?: string;
          decided_at?: string | null;
          decided_by?: string | null;
          decision_note?: string | null;
          id?: string;
          note?: string | null;
          ontology_id?: string;
          spec?: Json;
          status?: string;
          title?: string;
        };
        Relationships: [
          {
            foreignKeyName: "ontology_proposals_ontology_id_fkey";
            columns: ["ontology_id"];
            isOneToOne: false;
            referencedRelation: "ontologies";
            referencedColumns: ["id"];
          },
        ];
      };
      ontology_questions: {
        Row: {
          created_at: string;
          expected: Json | null;
          id: string;
          last_result: Json | null;
          ontology_id: string;
          query: Json;
          question: string;
          updated_at: string;
          verified_by: string | null;
        };
        Insert: {
          created_at?: string;
          expected?: Json | null;
          id?: string;
          last_result?: Json | null;
          ontology_id: string;
          query: Json;
          question: string;
          updated_at?: string;
          verified_by?: string | null;
        };
        Update: {
          created_at?: string;
          expected?: Json | null;
          id?: string;
          last_result?: Json | null;
          ontology_id?: string;
          query?: Json;
          question?: string;
          updated_at?: string;
          verified_by?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "ontology_questions_ontology_id_fkey";
            columns: ["ontology_id"];
            isOneToOne: false;
            referencedRelation: "ontologies";
            referencedColumns: ["id"];
          },
        ];
      };
      ontology_rule_runs: {
        Row: {
          errored: number;
          failed: number;
          finished_at: string | null;
          id: string;
          ontology_id: string;
          passed: number;
          results: Json;
          revision: number;
          rules_run: number;
          started_at: string;
          user_id: string | null;
        };
        Insert: {
          errored?: number;
          failed?: number;
          finished_at?: string | null;
          id?: string;
          ontology_id: string;
          passed?: number;
          results?: Json;
          revision: number;
          rules_run?: number;
          started_at?: string;
          user_id?: string | null;
        };
        Update: {
          errored?: number;
          failed?: number;
          finished_at?: string | null;
          id?: string;
          ontology_id?: string;
          passed?: number;
          results?: Json;
          revision?: number;
          rules_run?: number;
          started_at?: string;
          user_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "ontology_rule_runs_ontology_id_fkey";
            columns: ["ontology_id"];
            isOneToOne: false;
            referencedRelation: "ontologies";
            referencedColumns: ["id"];
          },
        ];
      };
      ontology_versions: {
        Row: {
          created_at: string;
          diff: Json | null;
          id: string;
          note: string | null;
          ontology_id: string;
          published_by: string | null;
          spec: Json;
          version: number;
        };
        Insert: {
          created_at?: string;
          diff?: Json | null;
          id?: string;
          note?: string | null;
          ontology_id: string;
          published_by?: string | null;
          spec: Json;
          version: number;
        };
        Update: {
          created_at?: string;
          diff?: Json | null;
          id?: string;
          note?: string | null;
          ontology_id?: string;
          published_by?: string | null;
          spec?: Json;
          version?: number;
        };
        Relationships: [
          {
            foreignKeyName: "ontology_versions_ontology_id_fkey";
            columns: ["ontology_id"];
            isOneToOne: false;
            referencedRelation: "ontologies";
            referencedColumns: ["id"];
          },
        ];
      };
      workflows: {
        Row: {
          id: string;
          user_id: string;
          name: string;
          description: string | null;
          feed_last: Json | null;
          feed_next_check_at: string | null;
          feed_trigger: Json | null;
          graph: Json;
          schedule: string;
          next_run_at: string | null;
          is_active: boolean;
          last_run_at: string | null;
          last_run_status: string | null;
          created_at: string;
          updated_at: string;
          cron_expr: string | null;
          timezone: string | null;
          params: Json;
          overlap: string;
          notify_on: string;
          trigger_token_hash: string | null;
          timeout_minutes: number;
          alert_trigger: Json | null;
          alert_started_at: string | null;
          alert_last: Json | null;
        };
        Insert: {
          id?: string;
          user_id: string;
          name: string;
          description?: string | null;
          feed_last?: Json | null;
          feed_next_check_at?: string | null;
          feed_trigger?: Json | null;
          graph?: Json;
          schedule?: string;
          next_run_at?: string | null;
          is_active?: boolean;
          last_run_at?: string | null;
          last_run_status?: string | null;
          created_at?: string;
          updated_at?: string;
          cron_expr?: string | null;
          timezone?: string | null;
          params?: Json;
          overlap?: string;
          notify_on?: string;
          trigger_token_hash?: string | null;
          timeout_minutes?: number;
          alert_trigger?: Json | null;
          alert_started_at?: string | null;
          alert_last?: Json | null;
        };
        Update: {
          id?: string;
          user_id?: string;
          name?: string;
          description?: string | null;
          feed_last?: Json | null;
          feed_next_check_at?: string | null;
          feed_trigger?: Json | null;
          graph?: Json;
          schedule?: string;
          next_run_at?: string | null;
          is_active?: boolean;
          last_run_at?: string | null;
          last_run_status?: string | null;
          created_at?: string;
          updated_at?: string;
          cron_expr?: string | null;
          timezone?: string | null;
          params?: Json;
          overlap?: string;
          notify_on?: string;
          trigger_token_hash?: string | null;
          timeout_minutes?: number;
          alert_trigger?: Json | null;
          alert_started_at?: string | null;
          alert_last?: Json | null;
        };
        Relationships: [];
      };
      workflow_runs: {
        Row: {
          id: string;
          workflow_id: string;
          user_id: string;
          state: string;
          trigger: string;
          graph: Json;
          error: string | null;
          started_at: string;
          finished_at: string | null;
          params: Json;
          branches: Json;
          parent_run_id: string | null;
          rerun_of: string | null;
          trigger_detail: Json | null;
        };
        Insert: {
          id?: string;
          workflow_id: string;
          user_id: string;
          state?: string;
          trigger?: string;
          graph?: Json;
          error?: string | null;
          started_at?: string;
          finished_at?: string | null;
          params?: Json;
          branches?: Json;
          parent_run_id?: string | null;
          rerun_of?: string | null;
          trigger_detail?: Json | null;
        };
        Update: {
          id?: string;
          workflow_id?: string;
          user_id?: string;
          state?: string;
          trigger?: string;
          graph?: Json;
          error?: string | null;
          started_at?: string;
          finished_at?: string | null;
          params?: Json;
          branches?: Json;
          parent_run_id?: string | null;
          rerun_of?: string | null;
          trigger_detail?: Json | null;
        };
        Relationships: [];
      };
      workflow_node_runs: {
        Row: {
          id: string;
          run_id: string;
          user_id: string;
          node_id: string;
          kind: string;
          label: string;
          state: string;
          target_run_id: string | null;
          error: string | null;
          started_at: string | null;
          finished_at: string | null;
          created_at: string;
          attempt: number;
          retry_at: string | null;
          wait_until: string | null;
          approval_id: string | null;
          branch: string | null;
          output: Json | null;
        };
        Insert: {
          id?: string;
          run_id: string;
          user_id: string;
          node_id: string;
          kind: string;
          label?: string;
          state?: string;
          target_run_id?: string | null;
          error?: string | null;
          started_at?: string | null;
          finished_at?: string | null;
          created_at?: string;
          attempt?: number;
          retry_at?: string | null;
          wait_until?: string | null;
          approval_id?: string | null;
          branch?: string | null;
          output?: Json | null;
        };
        Update: {
          id?: string;
          run_id?: string;
          user_id?: string;
          node_id?: string;
          kind?: string;
          label?: string;
          state?: string;
          target_run_id?: string | null;
          error?: string | null;
          started_at?: string | null;
          finished_at?: string | null;
          created_at?: string;
          attempt?: number;
          retry_at?: string | null;
          wait_until?: string | null;
          approval_id?: string | null;
          branch?: string | null;
          output?: Json | null;
        };
        Relationships: [];
      };
      bi_dashboards: {
        Row: {
          ai_model: string | null;
          created_at: string;
          description: string | null;
          filters: Json;
          folder_id: string | null;
          id: string;
          last_viewed_at: string | null;
          layout: Json;
          name: string;
          pages: Json;
          public_slug: string | null;
          published: boolean;
          published_at: string | null;
          theme: Json;
          updated_at: string;
          user_id: string;
          version: number;
          view_count: number;
          widgets: Json;
          workspace_id: string | null;
        };
        Insert: {
          ai_model?: string | null;
          created_at?: string;
          description?: string | null;
          filters?: Json;
          folder_id?: string | null;
          id?: string;
          last_viewed_at?: string | null;
          layout?: Json;
          name: string;
          pages?: Json;
          public_slug?: string | null;
          published?: boolean;
          published_at?: string | null;
          theme?: Json;
          updated_at?: string;
          user_id: string;
          version?: number;
          view_count?: number;
          widgets?: Json;
          workspace_id?: string | null;
        };
        Update: {
          ai_model?: string | null;
          created_at?: string;
          description?: string | null;
          filters?: Json;
          folder_id?: string | null;
          id?: string;
          last_viewed_at?: string | null;
          layout?: Json;
          name?: string;
          pages?: Json;
          public_slug?: string | null;
          published?: boolean;
          published_at?: string | null;
          theme?: Json;
          updated_at?: string;
          user_id?: string;
          version?: number;
          view_count?: number;
          widgets?: Json;
          workspace_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "bi_dashboards_folder_id_fkey";
            columns: ["folder_id"];
            isOneToOne: false;
            referencedRelation: "bi_folders";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "bi_dashboards_workspace_id_fkey";
            columns: ["workspace_id"];
            isOneToOne: false;
            referencedRelation: "bi_workspaces";
            referencedColumns: ["id"];
          },
        ];
      };
      bi_folders: {
        Row: {
          created_at: string;
          id: string;
          name: string;
          parent_id: string | null;
          user_id: string;
          workspace_id: string | null;
        };
        Insert: {
          created_at?: string;
          id?: string;
          name: string;
          parent_id?: string | null;
          user_id: string;
          workspace_id?: string | null;
        };
        Update: {
          created_at?: string;
          id?: string;
          name?: string;
          parent_id?: string | null;
          user_id?: string;
          workspace_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "bi_folders_parent_id_fkey";
            columns: ["parent_id"];
            isOneToOne: false;
            referencedRelation: "bi_folders";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "bi_folders_workspace_id_fkey";
            columns: ["workspace_id"];
            isOneToOne: false;
            referencedRelation: "bi_workspaces";
            referencedColumns: ["id"];
          },
        ];
      };
      bi_promotions: {
        Row: {
          created_at: string;
          id: string;
          note: string | null;
          promoted_by: string;
          source_dashboard_id: string;
          target_dashboard_id: string;
          target_workspace_id: string;
          updated_at: string;
        };
        Insert: {
          created_at?: string;
          id?: string;
          note?: string | null;
          promoted_by: string;
          source_dashboard_id: string;
          target_dashboard_id: string;
          target_workspace_id: string;
          updated_at?: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          note?: string | null;
          promoted_by?: string;
          source_dashboard_id?: string;
          target_dashboard_id?: string;
          target_workspace_id?: string;
          updated_at?: string;
        };
        Relationships: [
          {
            foreignKeyName: "bi_promotions_source_dashboard_id_fkey";
            columns: ["source_dashboard_id"];
            isOneToOne: false;
            referencedRelation: "bi_dashboards";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "bi_promotions_target_dashboard_id_fkey";
            columns: ["target_dashboard_id"];
            isOneToOne: false;
            referencedRelation: "bi_dashboards";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "bi_promotions_target_workspace_id_fkey";
            columns: ["target_workspace_id"];
            isOneToOne: false;
            referencedRelation: "bi_workspaces";
            referencedColumns: ["id"];
          },
        ];
      };
      bi_sample_dashboards: {
        Row: {
          description: string | null;
          filters: Json;
          id: string;
          layout: Json;
          name: string;
          pages: Json;
          sort: number;
          theme: Json;
          widgets: Json;
        };
        Insert: {
          description?: string | null;
          filters?: Json;
          id?: string;
          layout: Json;
          name: string;
          pages?: Json;
          sort: number;
          theme?: Json;
          widgets: Json;
        };
        Update: {
          description?: string | null;
          filters?: Json;
          id?: string;
          layout?: Json;
          name?: string;
          pages?: Json;
          sort?: number;
          theme?: Json;
          widgets?: Json;
        };
        Relationships: [];
      };
      bi_schedules: {
        Row: {
          at_hour: number;
          cadence: string;
          created_at: string;
          dashboard_id: string;
          email_report: boolean;
          enabled: boolean;
          id: string;
          last_error: string | null;
          last_run_at: string | null;
          last_status: string | null;
          next_run_at: string;
          user_id: string;
          weekday: number;
        };
        Insert: {
          at_hour?: number;
          cadence?: string;
          created_at?: string;
          dashboard_id: string;
          email_report?: boolean;
          enabled?: boolean;
          id?: string;
          last_error?: string | null;
          last_run_at?: string | null;
          last_status?: string | null;
          next_run_at?: string;
          user_id: string;
          weekday?: number;
        };
        Update: {
          at_hour?: number;
          cadence?: string;
          created_at?: string;
          dashboard_id?: string;
          email_report?: boolean;
          enabled?: boolean;
          id?: string;
          last_error?: string | null;
          last_run_at?: string | null;
          last_status?: string | null;
          next_run_at?: string;
          user_id?: string;
          weekday?: number;
        };
        Relationships: [
          {
            foreignKeyName: "bi_schedules_dashboard_id_fkey";
            columns: ["dashboard_id"];
            isOneToOne: true;
            referencedRelation: "bi_dashboards";
            referencedColumns: ["id"];
          },
        ];
      };
      bi_widget_results: {
        Row: {
          columns: Json;
          dashboard_id: string;
          refreshed_at: string;
          rows: Json;
          truncated: boolean;
          user_id: string;
          widget_id: string;
        };
        Insert: {
          columns?: Json;
          dashboard_id: string;
          refreshed_at?: string;
          rows?: Json;
          truncated?: boolean;
          user_id: string;
          widget_id: string;
        };
        Update: {
          columns?: Json;
          dashboard_id?: string;
          refreshed_at?: string;
          rows?: Json;
          truncated?: boolean;
          user_id?: string;
          widget_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "bi_widget_results_dashboard_id_fkey";
            columns: ["dashboard_id"];
            isOneToOne: false;
            referencedRelation: "bi_dashboards";
            referencedColumns: ["id"];
          },
        ];
      };
      bi_workspace_members: {
        Row: {
          created_at: string;
          created_by: string | null;
          id: string;
          principal_id: string;
          principal_type: string;
          role: string;
          workspace_id: string;
        };
        Insert: {
          created_at?: string;
          created_by?: string | null;
          id?: string;
          principal_id: string;
          principal_type: string;
          role?: string;
          workspace_id: string;
        };
        Update: {
          created_at?: string;
          created_by?: string | null;
          id?: string;
          principal_id?: string;
          principal_type?: string;
          role?: string;
          workspace_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "bi_workspace_members_workspace_id_fkey";
            columns: ["workspace_id"];
            isOneToOne: false;
            referencedRelation: "bi_workspaces";
            referencedColumns: ["id"];
          },
        ];
      };
      bi_workspaces: {
        Row: {
          created_at: string;
          created_by: string;
          description: string | null;
          id: string;
          name: string;
          updated_at: string;
        };
        Insert: {
          created_at?: string;
          created_by: string;
          description?: string | null;
          id?: string;
          name: string;
          updated_at?: string;
        };
        Update: {
          created_at?: string;
          created_by?: string;
          description?: string | null;
          id?: string;
          name?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      chatgpt_connections: {
        Row: {
          client_id: string;
          created_at: string;
          credentials: Json;
          email: string | null;
          ext_agent_host_id: string;
          expires_at: string | null;
          id: string;
          is_active: boolean;
          is_selected: boolean;
          last_used_at: string | null;
          name: string | null;
          picture: string | null;
          scopes: string[];
          subject: string;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          client_id: string;
          created_at?: string;
          credentials: Json;
          email?: string | null;
          ext_agent_host_id: string;
          expires_at?: string | null;
          id?: string;
          is_active?: boolean;
          is_selected?: boolean;
          last_used_at?: string | null;
          name?: string | null;
          picture?: string | null;
          scopes?: string[];
          subject: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          client_id?: string;
          created_at?: string;
          credentials?: Json;
          email?: string | null;
          ext_agent_host_id?: string;
          expires_at?: string | null;
          id?: string;
          is_active?: boolean;
          is_selected?: boolean;
          last_used_at?: string | null;
          name?: string | null;
          picture?: string | null;
          scopes?: string[];
          subject?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      chatgpt_host_config: {
        Row: {
          created_at: string;
          ext_agent_host_id: string;
          id: number;
          updated_at: string;
        };
        Insert: {
          created_at?: string;
          ext_agent_host_id: string;
          id?: number;
          updated_at?: string;
        };
        Update: {
          created_at?: string;
          ext_agent_host_id?: string;
          id?: number;
          updated_at?: string;
        };
        Relationships: [];
      };
      chatgpt_oauth_attempts: {
        Row: {
          client_id: string;
          context: Json;
          created_at: string;
          expires_at: string;
          id: string;
          redirect_uri: string;
          state: string;
          user_id: string;
        };
        Insert: {
          client_id: string;
          context: Json;
          created_at?: string;
          expires_at: string;
          id?: string;
          redirect_uri: string;
          state: string;
          user_id: string;
        };
        Update: {
          client_id?: string;
          context?: Json;
          created_at?: string;
          expires_at?: string;
          id?: string;
          redirect_uri?: string;
          state?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      budget_limits: {
        Row: {
          alert_thresholds: number[];
          alerts_enabled: boolean;
          cap_exceeded_notified_period: string | null;
          created_at: string;
          created_by: string | null;
          id: string;
          is_active: boolean;
          monthly_cap_usd: number;
          notified_period: string | null;
          notified_thresholds: number[];
          scope_id: string;
          scope_type: string;
          updated_at: string;
        };
        Insert: {
          alert_thresholds?: number[];
          alerts_enabled?: boolean;
          cap_exceeded_notified_period?: string | null;
          created_at?: string;
          created_by?: string | null;
          id?: string;
          is_active?: boolean;
          monthly_cap_usd: number;
          notified_period?: string | null;
          notified_thresholds?: number[];
          scope_id: string;
          scope_type: string;
          updated_at?: string;
        };
        Update: {
          alert_thresholds?: number[];
          alerts_enabled?: boolean;
          cap_exceeded_notified_period?: string | null;
          created_at?: string;
          created_by?: string | null;
          id?: string;
          is_active?: boolean;
          monthly_cap_usd?: number;
          notified_period?: string | null;
          notified_thresholds?: number[];
          scope_id?: string;
          scope_type?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      budget_settings: {
        Row: {
          alert_thresholds: number[];
          alerts_enabled: boolean;
          cap_exceeded_notified_period: string | null;
          created_at: string;
          id: string;
          monthly_cap_usd: number;
          notified_period: string | null;
          notified_thresholds: number[];
          updated_at: string;
          user_id: string;
        };
        Insert: {
          alert_thresholds?: number[];
          alerts_enabled?: boolean;
          cap_exceeded_notified_period?: string | null;
          created_at?: string;
          id?: string;
          monthly_cap_usd?: number;
          notified_period?: string | null;
          notified_thresholds?: number[];
          updated_at?: string;
          user_id: string;
        };
        Update: {
          alert_thresholds?: number[];
          alerts_enabled?: boolean;
          cap_exceeded_notified_period?: string | null;
          created_at?: string;
          id?: string;
          monthly_cap_usd?: number;
          notified_period?: string | null;
          notified_thresholds?: number[];
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      catalog_assets: {
        Row: {
          asset_type: string;
          columns: Json;
          created_at: string;
          description: string | null;
          file_count: number | null;
          format: string | null;
          fqn: string;
          id: string;
          last_crawled_at: string;
          metadata: Json;
          name: string;
          owner: string | null;
          pii: boolean;
          row_count: number | null;
          schema_hash: string | null;
          schema_name: string | null;
          size_bytes: number | null;
          source_id: string;
          status: string;
          tags: string[];
          user_id: string;
        };
        Insert: {
          asset_type: string;
          columns?: Json;
          created_at?: string;
          description?: string | null;
          file_count?: number | null;
          format?: string | null;
          fqn: string;
          id?: string;
          last_crawled_at?: string;
          metadata?: Json;
          name: string;
          owner?: string | null;
          pii?: boolean;
          row_count?: number | null;
          schema_hash?: string | null;
          schema_name?: string | null;
          size_bytes?: number | null;
          source_id: string;
          status?: string;
          tags?: string[];
          user_id: string;
        };
        Update: {
          asset_type?: string;
          columns?: Json;
          created_at?: string;
          description?: string | null;
          file_count?: number | null;
          format?: string | null;
          fqn?: string;
          id?: string;
          last_crawled_at?: string;
          metadata?: Json;
          name?: string;
          owner?: string | null;
          pii?: boolean;
          row_count?: number | null;
          schema_hash?: string | null;
          schema_name?: string | null;
          size_bytes?: number | null;
          source_id?: string;
          status?: string;
          tags?: string[];
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "catalog_assets_source_id_fkey";
            columns: ["source_id"];
            isOneToOne: false;
            referencedRelation: "catalog_sources";
            referencedColumns: ["id"];
          },
        ];
      };
      catalog_glossary_terms: {
        Row: {
          created_at: string;
          definition: string;
          id: string;
          term: string;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          definition?: string;
          id?: string;
          term: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          definition?: string;
          id?: string;
          term?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      catalog_lineage: {
        Row: {
          created_at: string;
          downstream_column: string | null;
          downstream_fqn: string;
          exact: boolean;
          id: string;
          pipeline_id: string | null;
          source_id: string | null;
          source_system: string;
          upstream_column: string | null;
          upstream_fqn: string;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          downstream_column?: string | null;
          downstream_fqn: string;
          exact?: boolean;
          id?: string;
          pipeline_id?: string | null;
          source_id?: string | null;
          source_system?: string;
          upstream_column?: string | null;
          upstream_fqn: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          downstream_column?: string | null;
          downstream_fqn?: string;
          exact?: boolean;
          id?: string;
          pipeline_id?: string | null;
          source_id?: string | null;
          source_system?: string;
          upstream_column?: string | null;
          upstream_fqn?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "catalog_lineage_pipeline_id_fkey";
            columns: ["pipeline_id"];
            isOneToOne: false;
            referencedRelation: "etl_pipelines";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "catalog_lineage_source_id_fkey";
            columns: ["source_id"];
            isOneToOne: false;
            referencedRelation: "catalog_sources";
            referencedColumns: ["id"];
          },
        ];
      };
      catalog_schema_versions: {
        Row: {
          changes: Json;
          fqn: string;
          id: string;
          recorded_at: string;
          schema_hash: string;
          source_id: string;
          user_id: string;
        };
        Insert: {
          changes: Json;
          fqn: string;
          id?: string;
          recorded_at?: string;
          schema_hash: string;
          source_id: string;
          user_id: string;
        };
        Update: {
          changes?: Json;
          fqn?: string;
          id?: string;
          recorded_at?: string;
          schema_hash?: string;
          source_id?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "catalog_schema_versions_source_id_fkey";
            columns: ["source_id"];
            isOneToOne: false;
            referencedRelation: "catalog_sources";
            referencedColumns: ["id"];
          },
        ];
      };
      catalog_sources: {
        Row: {
          config: Json;
          connection_id: string | null;
          crawl_schedule: string;
          crawl_stats: Json;
          created_at: string;
          credentials: Json | null;
          id: string;
          kind: string;
          last_crawl_at: string | null;
          last_error: string | null;
          name: string;
          next_crawl_at: string | null;
          status: string;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          config?: Json;
          connection_id?: string | null;
          crawl_schedule?: string;
          crawl_stats?: Json;
          created_at?: string;
          credentials?: Json | null;
          id?: string;
          kind: string;
          last_crawl_at?: string | null;
          last_error?: string | null;
          name: string;
          next_crawl_at?: string | null;
          status?: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          config?: Json;
          connection_id?: string | null;
          crawl_schedule?: string;
          crawl_stats?: Json;
          created_at?: string;
          credentials?: Json | null;
          id?: string;
          kind?: string;
          last_crawl_at?: string | null;
          last_error?: string | null;
          name?: string;
          next_crawl_at?: string | null;
          status?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "catalog_sources_connection_id_fkey";
            columns: ["connection_id"];
            isOneToOne: false;
            referencedRelation: "data_warehouse_connections";
            referencedColumns: ["id"];
          },
        ];
      };
      concurrency_leases: {
        Row: {
          acquired_at: string;
          bucket: string;
          expires_at: string;
          id: string;
        };
        Insert: {
          acquired_at?: string;
          bucket: string;
          expires_at: string;
          id?: string;
        };
        Update: {
          acquired_at?: string;
          bucket?: string;
          expires_at?: string;
          id?: string;
        };
        Relationships: [];
      };
      contact_messages: {
        Row: {
          admin_notes: string | null;
          created_at: string;
          email: string;
          id: string;
          message: string;
          name: string;
          source_page: string | null;
          status: string;
          subject: string | null;
          updated_at: string;
          user_agent: string | null;
        };
        Insert: {
          admin_notes?: string | null;
          created_at?: string;
          email: string;
          id?: string;
          message: string;
          name: string;
          source_page?: string | null;
          status?: string;
          subject?: string | null;
          updated_at?: string;
          user_agent?: string | null;
        };
        Update: {
          admin_notes?: string | null;
          created_at?: string;
          email?: string;
          id?: string;
          message?: string;
          name?: string;
          source_page?: string | null;
          status?: string;
          subject?: string | null;
          updated_at?: string;
          user_agent?: string | null;
        };
        Relationships: [];
      };
      conversation_memory: {
        Row: {
          conversation_id: string;
          created_at: string;
          last_summarized_message_id: string | null;
          scratchpad: Json;
          summary: string | null;
          summary_token_estimate: number;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          conversation_id: string;
          created_at?: string;
          last_summarized_message_id?: string | null;
          scratchpad?: Json;
          summary?: string | null;
          summary_token_estimate?: number;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          conversation_id?: string;
          created_at?: string;
          last_summarized_message_id?: string | null;
          scratchpad?: Json;
          summary?: string | null;
          summary_token_estimate?: number;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      conversations: {
        Row: {
          agent_id: string;
          created_at: string;
          id: string;
          title: string;
          updated_at: string;
          user_id: string;
          waiting_on_user: boolean;
        };
        Insert: {
          agent_id: string;
          created_at?: string;
          id?: string;
          title?: string;
          updated_at?: string;
          user_id: string;
          waiting_on_user?: boolean;
        };
        Update: {
          agent_id?: string;
          created_at?: string;
          id?: string;
          title?: string;
          updated_at?: string;
          user_id?: string;
          waiting_on_user?: boolean;
        };
        Relationships: [
          {
            foreignKeyName: "conversations_agent_id_fkey";
            columns: ["agent_id"];
            isOneToOne: false;
            referencedRelation: "agents";
            referencedColumns: ["id"];
          },
        ];
      };
      cron_locks: {
        Row: {
          holder: string | null;
          locked_until: string | null;
          name: string;
          updated_at: string;
        };
        Insert: {
          holder?: string | null;
          locked_until?: string | null;
          name: string;
          updated_at?: string;
        };
        Update: {
          holder?: string | null;
          locked_until?: string | null;
          name?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      customer_key_members: {
        Row: {
          added_by: string | null;
          created_at: string;
          customer_key_id: string;
          group_id: string | null;
          id: string;
          user_id: string | null;
        };
        Insert: {
          added_by?: string | null;
          created_at?: string;
          customer_key_id: string;
          group_id?: string | null;
          id?: string;
          user_id?: string | null;
        };
        Update: {
          added_by?: string | null;
          created_at?: string;
          customer_key_id?: string;
          group_id?: string | null;
          id?: string;
          user_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "customer_key_members_customer_key_id_fkey";
            columns: ["customer_key_id"];
            isOneToOne: false;
            referencedRelation: "customer_keys";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "customer_key_members_group_id_fkey";
            columns: ["group_id"];
            isOneToOne: false;
            referencedRelation: "iam_groups";
            referencedColumns: ["id"];
          },
        ];
      };
      customer_keys: {
        Row: {
          created_at: string;
          created_by: string | null;
          destroyed_at: string | null;
          destroyed_by: string | null;
          endpoint: string | null;
          id: string;
          iv: string | null;
          key_ref: string | null;
          kid: string;
          material: string | null;
          name: string;
          provider: string;
          wrapped_by: string | null;
        };
        Insert: {
          created_at?: string;
          created_by?: string | null;
          destroyed_at?: string | null;
          destroyed_by?: string | null;
          endpoint?: string | null;
          id?: string;
          iv?: string | null;
          key_ref?: string | null;
          kid: string;
          material?: string | null;
          name: string;
          provider: string;
          wrapped_by?: string | null;
        };
        Update: {
          created_at?: string;
          created_by?: string | null;
          destroyed_at?: string | null;
          destroyed_by?: string | null;
          endpoint?: string | null;
          id?: string;
          iv?: string | null;
          key_ref?: string | null;
          kid?: string;
          material?: string | null;
          name?: string;
          provider?: string;
          wrapped_by?: string | null;
        };
        Relationships: [];
      };
      data_incidents: {
        Row: {
          acknowledged_at: string | null;
          acknowledged_by: string | null;
          detail: Json;
          id: string;
          last_seen_at: string;
          monitor_id: string;
          notified_at: string | null;
          occurrences: number;
          opened_at: string;
          resolved_at: string | null;
          resolved_by: string | null;
          severity: string;
          status: string;
          title: string;
          user_id: string;
        };
        Insert: {
          acknowledged_at?: string | null;
          acknowledged_by?: string | null;
          detail?: Json;
          id?: string;
          last_seen_at?: string;
          monitor_id: string;
          notified_at?: string | null;
          occurrences?: number;
          opened_at?: string;
          resolved_at?: string | null;
          resolved_by?: string | null;
          severity: string;
          status?: string;
          title: string;
          user_id: string;
        };
        Update: {
          acknowledged_at?: string | null;
          acknowledged_by?: string | null;
          detail?: Json;
          id?: string;
          last_seen_at?: string;
          monitor_id?: string;
          notified_at?: string | null;
          occurrences?: number;
          opened_at?: string;
          resolved_at?: string | null;
          resolved_by?: string | null;
          severity?: string;
          status?: string;
          title?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "data_incidents_monitor_id_fkey";
            columns: ["monitor_id"];
            isOneToOne: false;
            referencedRelation: "data_monitors";
            referencedColumns: ["id"];
          },
        ];
      };
      data_monitor_runs: {
        Row: {
          baseline: Json | null;
          detail: Json;
          duration_ms: number | null;
          id: string;
          message: string | null;
          monitor_id: string;
          ran_at: string;
          snapshot_id: string | null;
          status: string;
          trigger: string;
          user_id: string;
          value: number | null;
        };
        Insert: {
          baseline?: Json | null;
          detail?: Json;
          duration_ms?: number | null;
          id?: string;
          message?: string | null;
          monitor_id: string;
          ran_at?: string;
          snapshot_id?: string | null;
          status: string;
          trigger?: string;
          user_id: string;
          value?: number | null;
        };
        Update: {
          baseline?: Json | null;
          detail?: Json;
          duration_ms?: number | null;
          id?: string;
          message?: string | null;
          monitor_id?: string;
          ran_at?: string;
          snapshot_id?: string | null;
          status?: string;
          trigger?: string;
          user_id?: string;
          value?: number | null;
        };
        Relationships: [
          {
            foreignKeyName: "data_monitor_runs_monitor_id_fkey";
            columns: ["monitor_id"];
            isOneToOne: false;
            referencedRelation: "data_monitors";
            referencedColumns: ["id"];
          },
        ];
      };
      data_monitors: {
        Row: {
          config: Json;
          consecutive_alerts: number;
          created_at: string;
          cron_expr: string | null;
          id: string;
          is_active: boolean;
          kind: string;
          last_message: string | null;
          last_run_at: string | null;
          last_status: string | null;
          last_value: number | null;
          name: string;
          next_run_at: string | null;
          schedule: string;
          schema_name: string;
          severity: string;
          source_kind: string;
          table_name: string;
          timezone: string | null;
          updated_at: string;
          user_id: string;
          warehouse_id: string | null;
        };
        Insert: {
          config?: Json;
          consecutive_alerts?: number;
          created_at?: string;
          cron_expr?: string | null;
          id?: string;
          is_active?: boolean;
          kind: string;
          last_message?: string | null;
          last_run_at?: string | null;
          last_status?: string | null;
          last_value?: number | null;
          name: string;
          next_run_at?: string | null;
          schedule?: string;
          schema_name: string;
          severity?: string;
          source_kind: string;
          table_name: string;
          timezone?: string | null;
          updated_at?: string;
          user_id: string;
          warehouse_id?: string | null;
        };
        Update: {
          config?: Json;
          consecutive_alerts?: number;
          created_at?: string;
          cron_expr?: string | null;
          id?: string;
          is_active?: boolean;
          kind?: string;
          last_message?: string | null;
          last_run_at?: string | null;
          last_status?: string | null;
          last_value?: number | null;
          name?: string;
          next_run_at?: string | null;
          schedule?: string;
          schema_name?: string;
          severity?: string;
          source_kind?: string;
          table_name?: string;
          timezone?: string | null;
          updated_at?: string;
          user_id?: string;
          warehouse_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "data_monitors_warehouse_id_fkey";
            columns: ["warehouse_id"];
            isOneToOne: false;
            referencedRelation: "data_warehouse_connections";
            referencedColumns: ["id"];
          },
        ];
      };
      data_quality_results: {
        Row: {
          detail: string | null;
          failing_rows: number;
          id: string;
          ran_at: string;
          status: string;
          table_id: string;
          test_id: string;
          total_rows: number;
          user_id: string;
        };
        Insert: {
          detail?: string | null;
          failing_rows?: number;
          id?: string;
          ran_at?: string;
          status: string;
          table_id: string;
          test_id: string;
          total_rows?: number;
          user_id: string;
        };
        Update: {
          detail?: string | null;
          failing_rows?: number;
          id?: string;
          ran_at?: string;
          status?: string;
          table_id?: string;
          test_id?: string;
          total_rows?: number;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "data_quality_results_table_id_fkey";
            columns: ["table_id"];
            isOneToOne: false;
            referencedRelation: "user_data_tables";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "data_quality_results_test_id_fkey";
            columns: ["test_id"];
            isOneToOne: false;
            referencedRelation: "data_quality_tests";
            referencedColumns: ["id"];
          },
        ];
      };
      data_quality_tests: {
        Row: {
          column_name: string | null;
          config: Json;
          created_at: string;
          enabled: boolean;
          id: string;
          kind: string;
          severity: string;
          table_id: string;
          user_id: string;
        };
        Insert: {
          column_name?: string | null;
          config?: Json;
          created_at?: string;
          enabled?: boolean;
          id?: string;
          kind: string;
          severity?: string;
          table_id: string;
          user_id: string;
        };
        Update: {
          column_name?: string | null;
          config?: Json;
          created_at?: string;
          enabled?: boolean;
          id?: string;
          kind?: string;
          severity?: string;
          table_id?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "data_quality_tests_table_id_fkey";
            columns: ["table_id"];
            isOneToOne: false;
            referencedRelation: "user_data_tables";
            referencedColumns: ["id"];
          },
        ];
      };
      data_warehouse_connections: {
        Row: {
          created_at: string;
          credentials: Json;
          credentials_rotated_at: string | null;
          id: string;
          is_active: boolean;
          last_test_error: string | null;
          last_test_status: string | null;
          last_tested_at: string | null;
          name: string;
          provider: string;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          credentials?: Json;
          credentials_rotated_at?: string | null;
          id?: string;
          is_active?: boolean;
          last_test_error?: string | null;
          last_test_status?: string | null;
          last_tested_at?: string | null;
          name: string;
          provider: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          credentials?: Json;
          credentials_rotated_at?: string | null;
          id?: string;
          is_active?: boolean;
          last_test_error?: string | null;
          last_test_status?: string | null;
          last_tested_at?: string | null;
          name?: string;
          provider?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      decisions: {
        Row: {
          created_at: string;
          id: string;
          kind: string;
          lakehouse_snapshot_id: string | null;
          root_ref: string | null;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          id: string;
          kind: string;
          lakehouse_snapshot_id?: string | null;
          root_ref?: string | null;
          user_id: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          kind?: string;
          lakehouse_snapshot_id?: string | null;
          root_ref?: string | null;
          user_id?: string;
        };
        Relationships: [];
      };
      deleted_accounts: {
        Row: {
          deleted_at: string;
          email_hash: string;
        };
        Insert: {
          deleted_at?: string;
          email_hash: string;
        };
        Update: {
          deleted_at?: string;
          email_hash?: string;
        };
        Relationships: [];
      };
      email_send_log: {
        Row: {
          created_at: string;
          error_message: string | null;
          id: string;
          message_id: string | null;
          metadata: Json | null;
          recipient_email: string;
          status: string;
          template_name: string;
        };
        Insert: {
          created_at?: string;
          error_message?: string | null;
          id?: string;
          message_id?: string | null;
          metadata?: Json | null;
          recipient_email: string;
          status: string;
          template_name: string;
        };
        Update: {
          created_at?: string;
          error_message?: string | null;
          id?: string;
          message_id?: string | null;
          metadata?: Json | null;
          recipient_email?: string;
          status?: string;
          template_name?: string;
        };
        Relationships: [];
      };
      email_unsubscribe_tokens: {
        Row: {
          created_at: string;
          email: string;
          id: string;
          token: string;
          used_at: string | null;
        };
        Insert: {
          created_at?: string;
          email: string;
          id?: string;
          token: string;
          used_at?: string | null;
        };
        Update: {
          created_at?: string;
          email?: string;
          id?: string;
          token?: string;
          used_at?: string | null;
        };
        Relationships: [];
      };
      embed_keys: {
        Row: {
          allow_ai: boolean;
          allowed_domains: string[];
          created_at: string;
          expires_at: string | null;
          id: string;
          is_active: boolean;
          key: string;
          last_used_at: string | null;
          last_used_ip: string | null;
          name: string;
          require_signed_viewer: boolean;
          resource_id: string;
          resource_type: string;
          revoked_at: string | null;
          rotated_from: string | null;
          transcript_retention_days: number;
          updated_at: string;
          use_count: number;
          user_id: string;
          viewer_attributes: string[];
          viewer_secret: Json | null;
        };
        Insert: {
          allow_ai?: boolean;
          allowed_domains?: string[];
          created_at?: string;
          expires_at?: string | null;
          id?: string;
          is_active?: boolean;
          key: string;
          last_used_at?: string | null;
          last_used_ip?: string | null;
          name: string;
          require_signed_viewer?: boolean;
          resource_id: string;
          resource_type: string;
          revoked_at?: string | null;
          rotated_from?: string | null;
          transcript_retention_days?: number;
          updated_at?: string;
          use_count?: number;
          user_id: string;
          viewer_attributes?: string[];
          viewer_secret?: Json | null;
        };
        Update: {
          allow_ai?: boolean;
          allowed_domains?: string[];
          created_at?: string;
          expires_at?: string | null;
          id?: string;
          is_active?: boolean;
          key?: string;
          last_used_at?: string | null;
          last_used_ip?: string | null;
          name?: string;
          require_signed_viewer?: boolean;
          resource_id?: string;
          resource_type?: string;
          revoked_at?: string | null;
          rotated_from?: string | null;
          transcript_retention_days?: number;
          updated_at?: string;
          use_count?: number;
          user_id?: string;
          viewer_attributes?: string[];
          viewer_secret?: Json | null;
        };
        Relationships: [
          {
            foreignKeyName: "embed_keys_rotated_from_fkey";
            columns: ["rotated_from"];
            isOneToOne: false;
            referencedRelation: "embed_keys";
            referencedColumns: ["id"];
          },
        ];
      };
      encryption_keys: {
        Row: {
          created_at: string;
          created_by: string | null;
          id: string;
          key_ref: string;
          kid: string;
          material: string;
          provider: string;
          retired_at: string | null;
        };
        Insert: {
          created_at?: string;
          created_by?: string | null;
          id?: string;
          key_ref: string;
          kid: string;
          material: string;
          provider: string;
          retired_at?: string | null;
        };
        Update: {
          created_at?: string;
          created_by?: string | null;
          id?: string;
          key_ref?: string;
          kid?: string;
          material?: string;
          provider?: string;
          retired_at?: string | null;
        };
        Relationships: [];
      };
      etl_ingest_events: {
        Row: {
          id: number;
          payload: Json;
          pipeline_id: string;
          received_at: string;
          user_id: string;
        };
        Insert: {
          id?: number;
          payload: Json;
          pipeline_id: string;
          received_at?: string;
          user_id: string;
        };
        Update: {
          id?: number;
          payload?: Json;
          pipeline_id?: string;
          received_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "etl_ingest_events_pipeline_id_fkey";
            columns: ["pipeline_id"];
            isOneToOne: false;
            referencedRelation: "etl_pipelines";
            referencedColumns: ["id"];
          },
        ];
      };
      etl_pipeline_state: {
        Row: {
          cursor_value: string | null;
          node_id: string;
          pipeline_id: string;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          cursor_value?: string | null;
          node_id: string;
          pipeline_id: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          cursor_value?: string | null;
          node_id?: string;
          pipeline_id?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "etl_pipeline_state_pipeline_id_fkey";
            columns: ["pipeline_id"];
            isOneToOne: false;
            referencedRelation: "etl_pipelines";
            referencedColumns: ["id"];
          },
        ];
      };
      etl_pipeline_versions: {
        Row: {
          created_at: string;
          graph: Json | null;
          id: string;
          mode: string;
          name: string;
          pipeline_id: string;
          requirements: string;
          source_code: string;
          user_id: string;
          version_no: number;
        };
        Insert: {
          created_at?: string;
          graph?: Json | null;
          id?: string;
          mode: string;
          name: string;
          pipeline_id: string;
          requirements?: string;
          source_code?: string;
          user_id: string;
          version_no: number;
        };
        Update: {
          created_at?: string;
          graph?: Json | null;
          id?: string;
          mode?: string;
          name?: string;
          pipeline_id?: string;
          requirements?: string;
          source_code?: string;
          user_id?: string;
          version_no?: number;
        };
        Relationships: [
          {
            foreignKeyName: "etl_pipeline_versions_pipeline_id_fkey";
            columns: ["pipeline_id"];
            isOneToOne: false;
            referencedRelation: "etl_pipelines";
            referencedColumns: ["id"];
          },
        ];
      };
      etl_pipelines: {
        Row: {
          alerts: Json;
          allow_concurrent: boolean;
          chain_ml_schedules: string[];
          chain_sql_models: string[] | null;
          created_at: string;
          cron_expr: string | null;
          default_params: Json | null;
          description: string | null;
          dest_catalog_source_id: string | null;
          engine: string;
          graph: Json | null;
          id: string;
          is_active: boolean;
          last_run_at: string | null;
          last_run_status: string | null;
          mode: string;
          name: string;
          next_run_at: string | null;
          poll_seconds: number;
          requirements: string;
          retry_count: number;
          run_after: string | null;
          schedule: string;
          secret_refs: string;
          source_code: string;
          timeout_minutes: number;
          timezone: string | null;
          trigger_token_hash: string | null;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          alerts?: Json;
          allow_concurrent?: boolean;
          chain_ml_schedules?: string[];
          chain_sql_models?: string[] | null;
          created_at?: string;
          cron_expr?: string | null;
          default_params?: Json | null;
          description?: string | null;
          dest_catalog_source_id?: string | null;
          engine?: string;
          graph?: Json | null;
          id?: string;
          is_active?: boolean;
          last_run_at?: string | null;
          last_run_status?: string | null;
          mode?: string;
          name: string;
          next_run_at?: string | null;
          poll_seconds?: number;
          requirements?: string;
          retry_count?: number;
          run_after?: string | null;
          schedule?: string;
          secret_refs?: string;
          source_code?: string;
          timeout_minutes?: number;
          timezone?: string | null;
          trigger_token_hash?: string | null;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          alerts?: Json;
          allow_concurrent?: boolean;
          chain_ml_schedules?: string[];
          chain_sql_models?: string[] | null;
          created_at?: string;
          cron_expr?: string | null;
          default_params?: Json | null;
          description?: string | null;
          dest_catalog_source_id?: string | null;
          engine?: string;
          graph?: Json | null;
          id?: string;
          is_active?: boolean;
          last_run_at?: string | null;
          last_run_status?: string | null;
          mode?: string;
          name?: string;
          next_run_at?: string | null;
          poll_seconds?: number;
          requirements?: string;
          retry_count?: number;
          run_after?: string | null;
          schedule?: string;
          secret_refs?: string;
          source_code?: string;
          timeout_minutes?: number;
          timezone?: string | null;
          trigger_token_hash?: string | null;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "etl_pipelines_run_after_fkey";
            columns: ["run_after"];
            isOneToOne: false;
            referencedRelation: "etl_pipelines";
            referencedColumns: ["id"];
          },
        ];
      };
      etl_quarantine: {
        Row: {
          id: string;
          pipeline_id: string;
          run_id: string | null;
          user_id: string;
          node_id: string;
          source: string | null;
          position: string;
          message_time: string | null;
          schema_id: number | null;
          reason: string;
          message: Json | null;
          payload_bytes: number;
          created_at: string;
        };
        Insert: {
          id?: string;
          pipeline_id: string;
          run_id?: string | null;
          user_id: string;
          node_id: string;
          source?: string | null;
          position: string;
          message_time?: string | null;
          schema_id?: number | null;
          reason: string;
          message?: Json | null;
          payload_bytes?: number;
          created_at?: string;
        };
        Update: {
          id?: string;
          pipeline_id?: string;
          run_id?: string | null;
          user_id?: string;
          node_id?: string;
          source?: string | null;
          position?: string;
          message_time?: string | null;
          schema_id?: number | null;
          reason?: string;
          message?: Json | null;
          payload_bytes?: number;
          created_at?: string;
        };
        Relationships: [];
      };
      etl_runs: {
        Row: {
          attempt: number;
          created_at: string;
          error: string | null;
          finished_at: string | null;
          id: string;
          logs: string | null;
          metrics: Json | null;
          params: Json | null;
          pipeline_id: string;
          retries_remaining: number;
          retry_at: string | null;
          session_id: string | null;
          source_code: string;
          spark_cluster_ref: string | null;
          spark_connect_url: string | null;
          started_at: string | null;
          status: string;
          trigger: string;
          user_id: string;
        };
        Insert: {
          attempt?: number;
          created_at?: string;
          error?: string | null;
          finished_at?: string | null;
          id?: string;
          logs?: string | null;
          metrics?: Json | null;
          params?: Json | null;
          pipeline_id: string;
          retries_remaining?: number;
          retry_at?: string | null;
          session_id?: string | null;
          source_code?: string;
          spark_cluster_ref?: string | null;
          spark_connect_url?: string | null;
          started_at?: string | null;
          status?: string;
          trigger?: string;
          user_id: string;
        };
        Update: {
          attempt?: number;
          created_at?: string;
          error?: string | null;
          finished_at?: string | null;
          id?: string;
          logs?: string | null;
          metrics?: Json | null;
          params?: Json | null;
          pipeline_id?: string;
          retries_remaining?: number;
          retry_at?: string | null;
          session_id?: string | null;
          source_code?: string;
          spark_cluster_ref?: string | null;
          spark_connect_url?: string | null;
          started_at?: string | null;
          status?: string;
          trigger?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "etl_runs_pipeline_id_fkey";
            columns: ["pipeline_id"];
            isOneToOne: false;
            referencedRelation: "etl_pipelines";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "etl_runs_session_id_fkey";
            columns: ["session_id"];
            isOneToOne: false;
            referencedRelation: "notebook_runtime_sessions";
            referencedColumns: ["id"];
          },
        ];
      };
      eval_cases: {
        Row: {
          created_at: string;
          dataset_id: string;
          expected: string | null;
          id: string;
          input: string;
          input_state: Json;
          name: string;
          sort: number;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          dataset_id: string;
          expected?: string | null;
          id?: string;
          input?: string;
          input_state?: Json;
          name?: string;
          sort?: number;
          user_id: string;
        };
        Update: {
          created_at?: string;
          dataset_id?: string;
          expected?: string | null;
          id?: string;
          input?: string;
          input_state?: Json;
          name?: string;
          sort?: number;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "eval_cases_dataset_id_fkey";
            columns: ["dataset_id"];
            isOneToOne: false;
            referencedRelation: "eval_datasets";
            referencedColumns: ["id"];
          },
        ];
      };
      eval_datasets: {
        Row: {
          created_at: string;
          description: string | null;
          id: string;
          name: string;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          description?: string | null;
          id?: string;
          name: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          description?: string | null;
          id?: string;
          name?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      eval_results: {
        Row: {
          case_expected: string | null;
          case_id: string | null;
          case_input: string;
          case_name: string;
          cost_usd: number;
          created_at: string;
          duration_ms: number;
          error: string | null;
          eval_run_id: string;
          id: string;
          judge: Json | null;
          output: string;
          score: number | null;
          status: string;
          swarm_run_id: string | null;
          user_id: string;
        };
        Insert: {
          case_expected?: string | null;
          case_id?: string | null;
          case_input?: string;
          case_name?: string;
          cost_usd?: number;
          created_at?: string;
          duration_ms?: number;
          error?: string | null;
          eval_run_id: string;
          id?: string;
          judge?: Json | null;
          output?: string;
          score?: number | null;
          status: string;
          swarm_run_id?: string | null;
          user_id: string;
        };
        Update: {
          case_expected?: string | null;
          case_id?: string | null;
          case_input?: string;
          case_name?: string;
          cost_usd?: number;
          created_at?: string;
          duration_ms?: number;
          error?: string | null;
          eval_run_id?: string;
          id?: string;
          judge?: Json | null;
          output?: string;
          score?: number | null;
          status?: string;
          swarm_run_id?: string | null;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "eval_results_case_id_fkey";
            columns: ["case_id"];
            isOneToOne: false;
            referencedRelation: "eval_cases";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "eval_results_eval_run_id_fkey";
            columns: ["eval_run_id"];
            isOneToOne: false;
            referencedRelation: "eval_runs";
            referencedColumns: ["id"];
          },
        ];
      };
      eval_runs: {
        Row: {
          avg_score: number | null;
          case_count: number;
          created_at: string;
          dataset_id: string | null;
          dataset_name: string;
          done_count: number;
          error_count: number;
          evaluator: Json;
          fail_count: number;
          finished_at: string | null;
          id: string;
          label: string;
          pass_count: number;
          reject_approvals: boolean;
          started_at: string;
          status: string;
          swarm_id: string | null;
          swarm_name: string;
          swarm_version_id: string | null;
          total_cost_usd: number;
          user_id: string;
        };
        Insert: {
          avg_score?: number | null;
          case_count?: number;
          created_at?: string;
          dataset_id?: string | null;
          dataset_name?: string;
          done_count?: number;
          error_count?: number;
          evaluator: Json;
          fail_count?: number;
          finished_at?: string | null;
          id?: string;
          label?: string;
          pass_count?: number;
          reject_approvals?: boolean;
          started_at?: string;
          status?: string;
          swarm_id?: string | null;
          swarm_name?: string;
          swarm_version_id?: string | null;
          total_cost_usd?: number;
          user_id: string;
        };
        Update: {
          avg_score?: number | null;
          case_count?: number;
          created_at?: string;
          dataset_id?: string | null;
          dataset_name?: string;
          done_count?: number;
          error_count?: number;
          evaluator?: Json;
          fail_count?: number;
          finished_at?: string | null;
          id?: string;
          label?: string;
          pass_count?: number;
          reject_approvals?: boolean;
          started_at?: string;
          status?: string;
          swarm_id?: string | null;
          swarm_name?: string;
          swarm_version_id?: string | null;
          total_cost_usd?: number;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "eval_runs_dataset_id_fkey";
            columns: ["dataset_id"];
            isOneToOne: false;
            referencedRelation: "eval_datasets";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "eval_runs_swarm_id_fkey";
            columns: ["swarm_id"];
            isOneToOne: false;
            referencedRelation: "swarms";
            referencedColumns: ["id"];
          },
        ];
      };
      execution_traces: {
        Row: {
          agent_id: string | null;
          agent_name: string;
          cost_scope_id: string | null;
          cost_scope_type: string | null;
          cost_usd: number;
          created_at: string;
          decision_id: string | null;
          error_message: string | null;
          id: string;
          latency_ms: number;
          llm_model: string;
          llm_provider: string;
          parent_trace_id: string | null;
          prompt: string | null;
          request_payload: Json;
          response_payload: Json;
          status: string;
          tokens_in: number;
          tokens_out: number;
          tool_calls: Json;
          user_id: string | null;
        };
        Insert: {
          agent_id?: string | null;
          agent_name: string;
          cost_scope_id?: string | null;
          cost_scope_type?: string | null;
          cost_usd?: number;
          created_at?: string;
          decision_id?: string | null;
          error_message?: string | null;
          id?: string;
          latency_ms?: number;
          llm_model: string;
          llm_provider?: string;
          parent_trace_id?: string | null;
          prompt?: string | null;
          request_payload?: Json;
          response_payload?: Json;
          status?: string;
          tokens_in?: number;
          tokens_out?: number;
          tool_calls?: Json;
          user_id?: string | null;
        };
        Update: {
          agent_id?: string | null;
          agent_name?: string;
          cost_scope_id?: string | null;
          cost_scope_type?: string | null;
          cost_usd?: number;
          created_at?: string;
          decision_id?: string | null;
          error_message?: string | null;
          id?: string;
          latency_ms?: number;
          llm_model?: string;
          llm_provider?: string;
          parent_trace_id?: string | null;
          prompt?: string | null;
          request_payload?: Json;
          response_payload?: Json;
          status?: string;
          tokens_in?: number;
          tokens_out?: number;
          tool_calls?: Json;
          user_id?: string | null;
        };
        Relationships: [];
      };
      feature_views: {
        Row: {
          created_at: string;
          description: string | null;
          feature_columns: string[];
          id: string;
          key_columns: string[];
          name: string;
          online_enabled: boolean;
          online_error: string | null;
          online_max_staleness_minutes: number | null;
          online_refreshed_at: string | null;
          online_rows: number | null;
          online_source_rows: number | null;
          schema_name: string;
          table_name: string;
          timestamp_column: string | null;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          description?: string | null;
          feature_columns?: string[];
          id?: string;
          key_columns: string[];
          name: string;
          online_enabled?: boolean;
          online_error?: string | null;
          online_max_staleness_minutes?: number | null;
          online_refreshed_at?: string | null;
          online_rows?: number | null;
          online_source_rows?: number | null;
          schema_name: string;
          table_name: string;
          timestamp_column?: string | null;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          description?: string | null;
          feature_columns?: string[];
          id?: string;
          key_columns?: string[];
          name?: string;
          online_enabled?: boolean;
          online_error?: string | null;
          online_max_staleness_minutes?: number | null;
          online_refreshed_at?: string | null;
          online_rows?: number | null;
          online_source_rows?: number | null;
          schema_name?: string;
          table_name?: string;
          timestamp_column?: string | null;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      gateway_cache: {
        Row: {
          answer: string;
          created_at: string;
          embedding: string;
          expires_at: string;
          hits: number;
          id: string;
          last_hit_at: string | null;
          model: string;
          prompt_hash: string;
          question: string;
          target_key: string;
          user_id: string;
        };
        Insert: {
          answer: string;
          created_at?: string;
          embedding: string;
          expires_at: string;
          hits?: number;
          id?: string;
          last_hit_at?: string | null;
          model: string;
          prompt_hash: string;
          question: string;
          target_key: string;
          user_id: string;
        };
        Update: {
          answer?: string;
          created_at?: string;
          embedding?: string;
          expires_at?: string;
          hits?: number;
          id?: string;
          last_hit_at?: string | null;
          model?: string;
          prompt_hash?: string;
          question?: string;
          target_key?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      gateway_keys: {
        Row: {
          agent_ids: string[];
          created_at: string;
          expires_at: string | null;
          fallback_models: string[];
          id: string;
          is_active: boolean;
          key_hash: string;
          key_prefix: string;
          last_used_at: string | null;
          last_used_ip: string | null;
          model_allow: string[];
          name: string;
          rate_limit_per_min: number | null;
          revoked_at: string | null;
          scopes: string[];
          semantic_cache: boolean;
          semantic_model_ids: string[];
          updated_at: string;
          use_count: number;
          user_id: string;
        };
        Insert: {
          agent_ids?: string[];
          created_at?: string;
          expires_at?: string | null;
          fallback_models?: string[];
          id?: string;
          is_active?: boolean;
          key_hash: string;
          key_prefix: string;
          last_used_at?: string | null;
          last_used_ip?: string | null;
          model_allow?: string[];
          name: string;
          rate_limit_per_min?: number | null;
          revoked_at?: string | null;
          scopes?: string[];
          semantic_cache?: boolean;
          semantic_model_ids?: string[];
          updated_at?: string;
          use_count?: number;
          user_id: string;
        };
        Update: {
          agent_ids?: string[];
          created_at?: string;
          expires_at?: string | null;
          fallback_models?: string[];
          id?: string;
          is_active?: boolean;
          key_hash?: string;
          key_prefix?: string;
          last_used_at?: string | null;
          last_used_ip?: string | null;
          model_allow?: string[];
          name?: string;
          rate_limit_per_min?: number | null;
          revoked_at?: string | null;
          scopes?: string[];
          semantic_cache?: boolean;
          semantic_model_ids?: string[];
          updated_at?: string;
          use_count?: number;
          user_id?: string;
        };
        Relationships: [];
      };
      git_export_config: {
        Row: {
          base_path: string;
          branch: string;
          created_at: string;
          host: string | null;
          last_error: string | null;
          last_export_at: string | null;
          last_status: string | null;
          provider: string;
          repo: string;
          token_enc: Json | null;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          base_path?: string;
          branch?: string;
          created_at?: string;
          host?: string | null;
          last_error?: string | null;
          last_export_at?: string | null;
          last_status?: string | null;
          provider: string;
          repo: string;
          token_enc?: Json | null;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          base_path?: string;
          branch?: string;
          created_at?: string;
          host?: string | null;
          last_error?: string | null;
          last_export_at?: string | null;
          last_status?: string | null;
          provider?: string;
          repo?: string;
          token_enc?: Json | null;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      iam_group_members: {
        Row: {
          added_by: string | null;
          created_at: string;
          group_id: string;
          id: string;
          user_id: string;
        };
        Insert: {
          added_by?: string | null;
          created_at?: string;
          group_id: string;
          id?: string;
          user_id: string;
        };
        Update: {
          added_by?: string | null;
          created_at?: string;
          group_id?: string;
          id?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "iam_group_members_group_id_fkey";
            columns: ["group_id"];
            isOneToOne: false;
            referencedRelation: "iam_groups";
            referencedColumns: ["id"];
          },
        ];
      };
      iam_groups: {
        Row: {
          created_at: string;
          created_by: string | null;
          description: string | null;
          external_id: string | null;
          id: string;
          name: string;
        };
        Insert: {
          created_at?: string;
          created_by?: string | null;
          description?: string | null;
          external_id?: string | null;
          id?: string;
          name: string;
        };
        Update: {
          created_at?: string;
          created_by?: string | null;
          description?: string | null;
          external_id?: string | null;
          id?: string;
          name?: string;
        };
        Relationships: [];
      };
      iam_model_rules: {
        Row: {
          created_at: string;
          created_by: string | null;
          id: string;
          model_pattern: string;
          principal_id: string;
          principal_type: string;
          provider: string;
        };
        Insert: {
          created_at?: string;
          created_by?: string | null;
          id?: string;
          model_pattern?: string;
          principal_id: string;
          principal_type: string;
          provider: string;
        };
        Update: {
          created_at?: string;
          created_by?: string | null;
          id?: string;
          model_pattern?: string;
          principal_id?: string;
          principal_type?: string;
          provider?: string;
        };
        Relationships: [];
      };
      iam_resource_grants: {
        Row: {
          column_mask: string[];
          created_at: string;
          created_by: string | null;
          id: string;
          principal_id: string;
          principal_type: string;
          resource_id: string;
          resource_type: string;
          row_filter: Json | null;
        };
        Insert: {
          column_mask?: string[];
          created_at?: string;
          created_by?: string | null;
          id?: string;
          principal_id: string;
          principal_type: string;
          resource_id: string;
          resource_type: string;
          row_filter?: Json | null;
        };
        Update: {
          column_mask?: string[];
          created_at?: string;
          created_by?: string | null;
          id?: string;
          principal_id?: string;
          principal_type?: string;
          resource_id?: string;
          resource_type?: string;
          row_filter?: Json | null;
        };
        Relationships: [];
      };
      iam_scim_tokens: {
        Row: {
          created_at: string;
          created_by: string | null;
          id: string;
          label: string;
          last_used_at: string | null;
          revoked_at: string | null;
          token_hash: string;
          token_prefix: string;
          use_count: number;
        };
        Insert: {
          created_at?: string;
          created_by?: string | null;
          id?: string;
          label: string;
          last_used_at?: string | null;
          revoked_at?: string | null;
          token_hash: string;
          token_prefix: string;
          use_count?: number;
        };
        Update: {
          created_at?: string;
          created_by?: string | null;
          id?: string;
          label?: string;
          last_used_at?: string | null;
          revoked_at?: string | null;
          token_hash?: string;
          token_prefix?: string;
          use_count?: number;
        };
        Relationships: [];
      };
      iam_settings: {
        Row: {
          allow_public_signup: boolean;
          audit_retention_days: number;
          deleted_account_notice_days: number;
          earlier_audit_retention_days: number | null;
          earlier_trace_retention_days: number | null;
          id: boolean;
          model_access_default: string;
          provenance_retention_days: number;
          query_history_retention_days: number;
          query_history_rules_from: string | null;
          retention_rules_from: string | null;
          sso_enabled: boolean;
          sso_enforced: boolean;
          trace_retention_days: number;
          updated_at: string;
        };
        Insert: {
          allow_public_signup?: boolean;
          audit_retention_days?: number;
          deleted_account_notice_days?: number;
          earlier_audit_retention_days?: number | null;
          earlier_trace_retention_days?: number | null;
          id?: boolean;
          model_access_default?: string;
          provenance_retention_days?: number;
          query_history_retention_days?: number;
          query_history_rules_from?: string | null;
          retention_rules_from?: string | null;
          sso_enabled?: boolean;
          sso_enforced?: boolean;
          trace_retention_days?: number;
          updated_at?: string;
        };
        Update: {
          allow_public_signup?: boolean;
          audit_retention_days?: number;
          deleted_account_notice_days?: number;
          earlier_audit_retention_days?: number | null;
          earlier_trace_retention_days?: number | null;
          id?: boolean;
          model_access_default?: string;
          provenance_retention_days?: number;
          query_history_retention_days?: number;
          query_history_rules_from?: string | null;
          retention_rules_from?: string | null;
          sso_enabled?: boolean;
          sso_enforced?: boolean;
          trace_retention_days?: number;
          updated_at?: string;
        };
        Relationships: [];
      };
      iam_user_attributes: {
        Row: {
          attr_values: Json;
          key: string;
          updated_at: string;
          updated_by: string | null;
          user_id: string;
        };
        Insert: {
          attr_values?: Json;
          key: string;
          updated_at?: string;
          updated_by?: string | null;
          user_id: string;
        };
        Update: {
          attr_values?: Json;
          key?: string;
          updated_at?: string;
          updated_by?: string | null;
          user_id?: string;
        };
        Relationships: [];
      };
      iceberg_catalogs: {
        Row: {
          auth_type: string;
          client_id_secret: string | null;
          client_secret_secret: string | null;
          created_at: string;
          endpoint: string;
          id: string;
          is_active: boolean;
          last_error: string | null;
          name: string;
          oauth2_server_uri: string | null;
          require_private: boolean;
          storage: string;
          token_secret: string | null;
          updated_at: string;
          user_id: string;
          warehouse: string;
        };
        Insert: {
          auth_type?: string;
          client_id_secret?: string | null;
          client_secret_secret?: string | null;
          created_at?: string;
          endpoint: string;
          id?: string;
          is_active?: boolean;
          last_error?: string | null;
          name: string;
          oauth2_server_uri?: string | null;
          require_private?: boolean;
          storage?: string;
          token_secret?: string | null;
          updated_at?: string;
          user_id: string;
          warehouse: string;
        };
        Update: {
          auth_type?: string;
          client_id_secret?: string | null;
          client_secret_secret?: string | null;
          created_at?: string;
          endpoint?: string;
          id?: string;
          is_active?: boolean;
          last_error?: string | null;
          name?: string;
          oauth2_server_uri?: string | null;
          require_private?: boolean;
          storage?: string;
          token_secret?: string | null;
          updated_at?: string;
          user_id?: string;
          warehouse?: string;
        };
        Relationships: [];
      };
      integrations: {
        Row: {
          config: Json;
          created_at: string;
          id: string;
          is_active: boolean;
          name: string;
          provider: string | null;
          type: string;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          config?: Json;
          created_at?: string;
          id?: string;
          is_active?: boolean;
          name: string;
          provider?: string | null;
          type: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          config?: Json;
          created_at?: string;
          id?: string;
          is_active?: boolean;
          name?: string;
          provider?: string | null;
          type?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      kb_chunk_parents: {
        Row: {
          content: string;
          created_at: string;
          document_id: string;
          id: string;
          is_sample: boolean;
          knowledge_base_id: string;
          parent_index: number;
          user_id: string | null;
        };
        Insert: {
          content: string;
          created_at?: string;
          document_id: string;
          id?: string;
          is_sample?: boolean;
          knowledge_base_id: string;
          parent_index: number;
          user_id?: string | null;
        };
        Update: {
          content?: string;
          created_at?: string;
          document_id?: string;
          id?: string;
          is_sample?: boolean;
          knowledge_base_id?: string;
          parent_index?: number;
          user_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "kb_chunk_parents_document_id_fkey";
            columns: ["document_id"];
            isOneToOne: false;
            referencedRelation: "knowledge_documents";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "kb_chunk_parents_knowledge_base_id_fkey";
            columns: ["knowledge_base_id"];
            isOneToOne: false;
            referencedRelation: "knowledge_bases";
            referencedColumns: ["id"];
          },
        ];
      };
      kb_chunks: {
        Row: {
          chunk_index: number;
          chunk_kind: string;
          content: string;
          created_at: string;
          document_id: string;
          embedding: string;
          fts: unknown;
          id: string;
          is_sample: boolean;
          knowledge_base_id: string;
          parent_id: string | null;
          question: string | null;
          token_estimate: number | null;
          user_id: string;
        };
        Insert: {
          chunk_index: number;
          chunk_kind?: string;
          content: string;
          created_at?: string;
          document_id: string;
          embedding: string;
          fts?: unknown;
          id?: string;
          is_sample?: boolean;
          knowledge_base_id: string;
          parent_id?: string | null;
          question?: string | null;
          token_estimate?: number | null;
          user_id: string;
        };
        Update: {
          chunk_index?: number;
          chunk_kind?: string;
          content?: string;
          created_at?: string;
          document_id?: string;
          embedding?: string;
          fts?: unknown;
          id?: string;
          is_sample?: boolean;
          knowledge_base_id?: string;
          parent_id?: string | null;
          question?: string | null;
          token_estimate?: number | null;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "kb_chunks_document_id_fkey";
            columns: ["document_id"];
            isOneToOne: false;
            referencedRelation: "knowledge_documents";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "kb_chunks_knowledge_base_id_fkey";
            columns: ["knowledge_base_id"];
            isOneToOne: false;
            referencedRelation: "knowledge_bases";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "kb_chunks_parent_id_fkey";
            columns: ["parent_id"];
            isOneToOne: false;
            referencedRelation: "kb_chunk_parents";
            referencedColumns: ["id"];
          },
        ];
      };
      kb_graph_entities: {
        Row: {
          created_at: string;
          description: string | null;
          id: string;
          is_sample: boolean;
          knowledge_base_id: string;
          mention_count: number;
          name: string;
          normalized_name: string;
          type: string;
          updated_at: string;
          user_id: string | null;
        };
        Insert: {
          created_at?: string;
          description?: string | null;
          id?: string;
          is_sample?: boolean;
          knowledge_base_id: string;
          mention_count?: number;
          name: string;
          normalized_name: string;
          type?: string;
          updated_at?: string;
          user_id?: string | null;
        };
        Update: {
          created_at?: string;
          description?: string | null;
          id?: string;
          is_sample?: boolean;
          knowledge_base_id?: string;
          mention_count?: number;
          name?: string;
          normalized_name?: string;
          type?: string;
          updated_at?: string;
          user_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "kb_graph_entities_knowledge_base_id_fkey";
            columns: ["knowledge_base_id"];
            isOneToOne: false;
            referencedRelation: "knowledge_bases";
            referencedColumns: ["id"];
          },
        ];
      };
      kb_graph_mentions: {
        Row: {
          char_start: number | null;
          created_at: string;
          document_id: string | null;
          entity_id: string;
          id: string;
          is_sample: boolean;
          snippet: string;
        };
        Insert: {
          char_start?: number | null;
          created_at?: string;
          document_id?: string | null;
          entity_id: string;
          id?: string;
          is_sample?: boolean;
          snippet: string;
        };
        Update: {
          char_start?: number | null;
          created_at?: string;
          document_id?: string | null;
          entity_id?: string;
          id?: string;
          is_sample?: boolean;
          snippet?: string;
        };
        Relationships: [
          {
            foreignKeyName: "kb_graph_mentions_document_id_fkey";
            columns: ["document_id"];
            isOneToOne: false;
            referencedRelation: "knowledge_documents";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "kb_graph_mentions_entity_id_fkey";
            columns: ["entity_id"];
            isOneToOne: false;
            referencedRelation: "kb_graph_entities";
            referencedColumns: ["id"];
          },
        ];
      };
      kb_graph_relations: {
        Row: {
          created_at: string;
          document_id: string | null;
          id: string;
          is_sample: boolean;
          knowledge_base_id: string;
          predicate: string;
          source_entity_id: string;
          target_entity_id: string;
          user_id: string | null;
          weight: number;
        };
        Insert: {
          created_at?: string;
          document_id?: string | null;
          id?: string;
          is_sample?: boolean;
          knowledge_base_id: string;
          predicate: string;
          source_entity_id: string;
          target_entity_id: string;
          user_id?: string | null;
          weight?: number;
        };
        Update: {
          created_at?: string;
          document_id?: string | null;
          id?: string;
          is_sample?: boolean;
          knowledge_base_id?: string;
          predicate?: string;
          source_entity_id?: string;
          target_entity_id?: string;
          user_id?: string | null;
          weight?: number;
        };
        Relationships: [
          {
            foreignKeyName: "kb_graph_relations_document_id_fkey";
            columns: ["document_id"];
            isOneToOne: false;
            referencedRelation: "knowledge_documents";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "kb_graph_relations_knowledge_base_id_fkey";
            columns: ["knowledge_base_id"];
            isOneToOne: false;
            referencedRelation: "knowledge_bases";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "kb_graph_relations_source_entity_id_fkey";
            columns: ["source_entity_id"];
            isOneToOne: false;
            referencedRelation: "kb_graph_entities";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "kb_graph_relations_target_entity_id_fkey";
            columns: ["target_entity_id"];
            isOneToOne: false;
            referencedRelation: "kb_graph_entities";
            referencedColumns: ["id"];
          },
        ];
      };
      kb_index_jobs: {
        Row: {
          attempts: number;
          claim: string | null;
          document_id: string;
          error: string | null;
          expected: number | null;
          fingerprint: string;
          finished_at: string | null;
          heartbeat_at: string | null;
          knowledge_base_id: string;
          model: string;
          next_attempt_at: string;
          provider: string;
          queued_at: string;
          state: string;
          stored: number;
          surface: string;
          user_id: string;
          warning: string | null;
        };
        Insert: {
          attempts?: number;
          claim?: string | null;
          document_id: string;
          error?: string | null;
          expected?: number | null;
          fingerprint?: string;
          finished_at?: string | null;
          heartbeat_at?: string | null;
          knowledge_base_id: string;
          model?: string;
          next_attempt_at?: string;
          provider?: string;
          queued_at?: string;
          state?: string;
          stored?: number;
          surface?: string;
          user_id: string;
          warning?: string | null;
        };
        Update: {
          attempts?: number;
          claim?: string | null;
          document_id?: string;
          error?: string | null;
          expected?: number | null;
          fingerprint?: string;
          finished_at?: string | null;
          heartbeat_at?: string | null;
          knowledge_base_id?: string;
          model?: string;
          next_attempt_at?: string;
          provider?: string;
          queued_at?: string;
          state?: string;
          stored?: number;
          surface?: string;
          user_id?: string;
          warning?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "kb_index_jobs_document_id_fkey";
            columns: ["document_id"];
            isOneToOne: true;
            referencedRelation: "knowledge_documents";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "kb_index_jobs_knowledge_base_id_fkey";
            columns: ["knowledge_base_id"];
            isOneToOne: false;
            referencedRelation: "knowledge_bases";
            referencedColumns: ["id"];
          },
        ];
      };
      kb_sources: {
        Row: {
          access_scope: string;
          config: Json;
          created_at: string;
          credentials: Json | null;
          error: string | null;
          id: string;
          is_sample: boolean;
          kind: string;
          knowledge_base_id: string;
          label: string | null;
          last_sync_stats: Json | null;
          last_synced_at: string | null;
          next_sync_at: string | null;
          status: string;
          sync_schedule: string;
          updated_at: string;
          user_id: string | null;
        };
        Insert: {
          access_scope?: string;
          config?: Json;
          created_at?: string;
          credentials?: Json | null;
          error?: string | null;
          id?: string;
          is_sample?: boolean;
          kind: string;
          knowledge_base_id: string;
          label?: string | null;
          last_sync_stats?: Json | null;
          last_synced_at?: string | null;
          next_sync_at?: string | null;
          status?: string;
          sync_schedule?: string;
          updated_at?: string;
          user_id?: string | null;
        };
        Update: {
          access_scope?: string;
          config?: Json;
          created_at?: string;
          credentials?: Json | null;
          error?: string | null;
          id?: string;
          is_sample?: boolean;
          kind?: string;
          knowledge_base_id?: string;
          label?: string | null;
          last_sync_stats?: Json | null;
          last_synced_at?: string | null;
          next_sync_at?: string | null;
          status?: string;
          sync_schedule?: string;
          updated_at?: string;
          user_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "kb_sources_knowledge_base_id_fkey";
            columns: ["knowledge_base_id"];
            isOneToOne: false;
            referencedRelation: "knowledge_bases";
            referencedColumns: ["id"];
          },
        ];
      };
      knowledge_bases: {
        Row: {
          created_at: string;
          description: string | null;
          id: string;
          is_sample: boolean;
          kb_graph_built_at: string | null;
          kb_graph_error: string | null;
          kb_graph_status: string | null;
          name: string;
          retrieval_settings: Json | null;
          updated_at: string;
          user_id: string | null;
        };
        Insert: {
          created_at?: string;
          description?: string | null;
          id?: string;
          is_sample?: boolean;
          kb_graph_built_at?: string | null;
          kb_graph_error?: string | null;
          kb_graph_status?: string | null;
          name: string;
          retrieval_settings?: Json | null;
          updated_at?: string;
          user_id?: string | null;
        };
        Update: {
          created_at?: string;
          description?: string | null;
          id?: string;
          is_sample?: boolean;
          kb_graph_built_at?: string | null;
          kb_graph_error?: string | null;
          kb_graph_status?: string | null;
          name?: string;
          retrieval_settings?: Json | null;
          updated_at?: string;
          user_id?: string | null;
        };
        Relationships: [];
      };
      knowledge_documents: {
        Row: {
          acl_principals: string[] | null;
          content: string | null;
          content_hash: string | null;
          created_at: string;
          external_id: string | null;
          file_url: string | null;
          id: string;
          is_sample: boolean;
          knowledge_base_id: string;
          metadata: Json | null;
          name: string;
          source_id: string | null;
          user_id: string | null;
        };
        Insert: {
          acl_principals?: string[] | null;
          content?: string | null;
          content_hash?: string | null;
          created_at?: string;
          external_id?: string | null;
          file_url?: string | null;
          id?: string;
          is_sample?: boolean;
          knowledge_base_id: string;
          metadata?: Json | null;
          name: string;
          source_id?: string | null;
          user_id?: string | null;
        };
        Update: {
          acl_principals?: string[] | null;
          content?: string | null;
          content_hash?: string | null;
          created_at?: string;
          external_id?: string | null;
          file_url?: string | null;
          id?: string;
          is_sample?: boolean;
          knowledge_base_id?: string;
          metadata?: Json | null;
          name?: string;
          source_id?: string | null;
          user_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "knowledge_documents_knowledge_base_id_fkey";
            columns: ["knowledge_base_id"];
            isOneToOne: false;
            referencedRelation: "knowledge_bases";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "knowledge_documents_source_id_fkey";
            columns: ["source_id"];
            isOneToOne: false;
            referencedRelation: "kb_sources";
            referencedColumns: ["id"];
          },
        ];
      };
      lakehouse_change_feeds: {
        Row: {
          created_at: string;
          id: string;
          name: string;
          owner_id: string;
          schema_name: string;
          table_name: string;
        };
        Insert: {
          created_at?: string;
          id?: string;
          name: string;
          owner_id: string;
          schema_name: string;
          table_name: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          name?: string;
          owner_id?: string;
          schema_name?: string;
          table_name?: string;
        };
        Relationships: [];
      };
      lakehouse_functions: {
        Row: {
          body: string;
          created_at: string;
          description: string | null;
          id: string;
          name: string;
          params: Json;
          returns: string | null;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          body: string;
          created_at?: string;
          description?: string | null;
          id?: string;
          name: string;
          params?: Json;
          returns?: string | null;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          body?: string;
          created_at?: string;
          description?: string | null;
          id?: string;
          name?: string;
          params?: Json;
          returns?: string | null;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      lakehouse_materialized_views: {
        Row: {
          created_at: string;
          id: string;
          is_active: boolean;
          last_duration_ms: number | null;
          last_error: string | null;
          last_refreshed_at: string | null;
          last_row_count: number | null;
          last_status: string | null;
          next_run_at: string | null;
          schedule: string;
          schema_name: string;
          sql: string;
          table_name: string;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          id?: string;
          is_active?: boolean;
          last_duration_ms?: number | null;
          last_error?: string | null;
          last_refreshed_at?: string | null;
          last_row_count?: number | null;
          last_status?: string | null;
          next_run_at?: string | null;
          schedule?: string;
          schema_name: string;
          sql: string;
          table_name: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          is_active?: boolean;
          last_duration_ms?: number | null;
          last_error?: string | null;
          last_refreshed_at?: string | null;
          last_row_count?: number | null;
          last_status?: string | null;
          next_run_at?: string | null;
          schedule?: string;
          schema_name?: string;
          sql?: string;
          table_name?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      lakehouse_procedures: {
        Row: {
          body: string;
          created_at: string;
          description: string | null;
          id: string;
          name: string;
          params: Json;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          body: string;
          created_at?: string;
          description?: string | null;
          id?: string;
          name: string;
          params?: Json;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          body?: string;
          created_at?: string;
          description?: string | null;
          id?: string;
          name?: string;
          params?: Json;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      lakehouse_remote_functions: {
        Row: {
          batch_size: number;
          cache_hours: number;
          created_at: string;
          description: string | null;
          header_name: string | null;
          header_value: string | null;
          id: string;
          name: string;
          params: Json;
          returns: string;
          timeout_seconds: number;
          updated_at: string;
          url: string;
          user_id: string;
        };
        Insert: {
          batch_size?: number;
          cache_hours?: number;
          created_at?: string;
          description?: string | null;
          header_name?: string | null;
          header_value?: string | null;
          id?: string;
          name: string;
          params?: Json;
          returns: string;
          timeout_seconds?: number;
          updated_at?: string;
          url: string;
          user_id: string;
        };
        Update: {
          batch_size?: number;
          cache_hours?: number;
          created_at?: string;
          description?: string | null;
          header_name?: string | null;
          header_value?: string | null;
          id?: string;
          name?: string;
          params?: Json;
          returns?: string;
          timeout_seconds?: number;
          updated_at?: string;
          url?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      lakehouse_query_history: {
        Row: {
          cached: boolean;
          created_at: string;
          duration_ms: number | null;
          engine: string;
          error: string | null;
          id: number;
          kind: string;
          retries: number;
          row_count: number | null;
          rows_scanned: number | null;
          sql: string;
          status: string;
          user_id: string;
        };
        Insert: {
          cached?: boolean;
          created_at?: string;
          duration_ms?: number | null;
          engine?: string;
          error?: string | null;
          id?: number;
          kind: string;
          retries?: number;
          row_count?: number | null;
          rows_scanned?: number | null;
          sql: string;
          status: string;
          user_id: string;
        };
        Update: {
          cached?: boolean;
          created_at?: string;
          duration_ms?: number | null;
          engine?: string;
          error?: string | null;
          id?: number;
          kind?: string;
          retries?: number;
          row_count?: number | null;
          rows_scanned?: number | null;
          sql?: string;
          status?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      lakehouse_schemas: {
        Row: {
          created_at: string;
          description: string | null;
          iceberg_catalog_id: string | null;
          iceberg_namespace: string | null;
          id: string;
          lake_source_id: string | null;
          name: string;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          description?: string | null;
          iceberg_catalog_id?: string | null;
          iceberg_namespace?: string | null;
          id?: string;
          lake_source_id?: string | null;
          name: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          description?: string | null;
          iceberg_catalog_id?: string | null;
          iceberg_namespace?: string | null;
          id?: string;
          lake_source_id?: string | null;
          name?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "lakehouse_schemas_iceberg_catalog_id_fkey";
            columns: ["iceberg_catalog_id"];
            isOneToOne: false;
            referencedRelation: "iceberg_catalogs";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "lakehouse_schemas_lake_source_id_fkey";
            columns: ["lake_source_id"];
            isOneToOne: false;
            referencedRelation: "catalog_sources";
            referencedColumns: ["id"];
          },
        ];
      };
      lakehouse_table_layouts: {
        Row: {
          cluster_columns: string[];
          created_at: string;
          id: string;
          keep_clustered: boolean;
          last_error: string | null;
          last_rewrite_at: string | null;
          last_rewrite_files_after: number | null;
          last_rewrite_files_before: number | null;
          last_rewrite_ms: number | null;
          last_rewrite_rows: number | null;
          last_rewrite_snapshot: number | null;
          schema_name: string;
          table_name: string;
          target_file_bytes: number | null;
          updated_at: string;
          updated_by: string | null;
        };
        Insert: {
          cluster_columns?: string[];
          created_at?: string;
          id?: string;
          keep_clustered?: boolean;
          last_error?: string | null;
          last_rewrite_at?: string | null;
          last_rewrite_files_after?: number | null;
          last_rewrite_files_before?: number | null;
          last_rewrite_ms?: number | null;
          last_rewrite_rows?: number | null;
          last_rewrite_snapshot?: number | null;
          schema_name: string;
          table_name: string;
          target_file_bytes?: number | null;
          updated_at?: string;
          updated_by?: string | null;
        };
        Update: {
          cluster_columns?: string[];
          created_at?: string;
          id?: string;
          keep_clustered?: boolean;
          last_error?: string | null;
          last_rewrite_at?: string | null;
          last_rewrite_files_after?: number | null;
          last_rewrite_files_before?: number | null;
          last_rewrite_ms?: number | null;
          last_rewrite_rows?: number | null;
          last_rewrite_snapshot?: number | null;
          schema_name?: string;
          table_name?: string;
          target_file_bytes?: number | null;
          updated_at?: string;
          updated_by?: string | null;
        };
        Relationships: [];
      };
      lakehouse_share_snapshots: {
        Row: {
          columns: Json;
          created_at: string;
          files: Json;
          fingerprint: string;
          id: string;
          policy_hash: string;
          prefix: string;
          row_count: number;
          share_table_id: string;
          snapshot_id: string;
        };
        Insert: {
          columns?: Json;
          created_at?: string;
          files?: Json;
          fingerprint: string;
          id?: string;
          policy_hash: string;
          prefix: string;
          row_count?: number;
          share_table_id: string;
          snapshot_id: string;
        };
        Update: {
          columns?: Json;
          created_at?: string;
          files?: Json;
          fingerprint?: string;
          id?: string;
          policy_hash?: string;
          prefix?: string;
          row_count?: number;
          share_table_id?: string;
          snapshot_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "lakehouse_share_snapshots_share_table_id_fkey";
            columns: ["share_table_id"];
            isOneToOne: false;
            referencedRelation: "lakehouse_share_tables";
            referencedColumns: ["id"];
          },
        ];
      };
      lakehouse_share_tables: {
        Row: {
          created_at: string;
          id: string;
          mask_style: string;
          masked_columns: string[];
          row_filter: string | null;
          schema_name: string;
          share_id: string;
          shared_as: string;
          table_name: string;
        };
        Insert: {
          created_at?: string;
          id?: string;
          mask_style?: string;
          masked_columns?: string[];
          row_filter?: string | null;
          schema_name: string;
          share_id: string;
          shared_as: string;
          table_name: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          mask_style?: string;
          masked_columns?: string[];
          row_filter?: string | null;
          schema_name?: string;
          share_id?: string;
          shared_as?: string;
          table_name?: string;
        };
        Relationships: [
          {
            foreignKeyName: "lakehouse_share_tables_share_id_fkey";
            columns: ["share_id"];
            isOneToOne: false;
            referencedRelation: "lakehouse_shares";
            referencedColumns: ["id"];
          },
        ];
      };
      lakehouse_share_tokens: {
        Row: {
          created_at: string;
          created_by: string | null;
          expires_at: string | null;
          id: string;
          label: string;
          last_used_at: string | null;
          recipient_email: string | null;
          revoked_at: string | null;
          share_id: string;
          token_hash: string;
          token_prefix: string;
          use_count: number;
        };
        Insert: {
          created_at?: string;
          created_by?: string | null;
          expires_at?: string | null;
          id?: string;
          label: string;
          last_used_at?: string | null;
          recipient_email?: string | null;
          revoked_at?: string | null;
          share_id: string;
          token_hash: string;
          token_prefix: string;
          use_count?: number;
        };
        Update: {
          created_at?: string;
          created_by?: string | null;
          expires_at?: string | null;
          id?: string;
          label?: string;
          last_used_at?: string | null;
          recipient_email?: string | null;
          revoked_at?: string | null;
          share_id?: string;
          token_hash?: string;
          token_prefix?: string;
          use_count?: number;
        };
        Relationships: [
          {
            foreignKeyName: "lakehouse_share_tokens_share_id_fkey";
            columns: ["share_id"];
            isOneToOne: false;
            referencedRelation: "lakehouse_shares";
            referencedColumns: ["id"];
          },
        ];
      };
      lakehouse_shares: {
        Row: {
          created_at: string;
          description: string | null;
          id: string;
          name: string;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          description?: string | null;
          id?: string;
          name: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          description?: string | null;
          id?: string;
          name?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      lakehouse_spark_queries: {
        Row: {
          created_at: string;
          error: string | null;
          finished_at: string | null;
          id: string;
          logs: string | null;
          result: Json | null;
          row_cap: number;
          session_id: string | null;
          snapshot: number | null;
          spark_cluster_ref: string | null;
          spark_connect_url: string | null;
          sql: string;
          started_at: string | null;
          status: string;
          tables: Json;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          error?: string | null;
          finished_at?: string | null;
          id?: string;
          logs?: string | null;
          result?: Json | null;
          row_cap?: number;
          session_id?: string | null;
          snapshot?: number | null;
          spark_cluster_ref?: string | null;
          spark_connect_url?: string | null;
          sql: string;
          started_at?: string | null;
          status?: string;
          tables?: Json;
          user_id: string;
        };
        Update: {
          created_at?: string;
          error?: string | null;
          finished_at?: string | null;
          id?: string;
          logs?: string | null;
          result?: Json | null;
          row_cap?: number;
          session_id?: string | null;
          snapshot?: number | null;
          spark_cluster_ref?: string | null;
          spark_connect_url?: string | null;
          sql?: string;
          started_at?: string | null;
          status?: string;
          tables?: Json;
          user_id?: string;
        };
        Relationships: [];
      };
      lakehouse_statement_runs: {
        Row: {
          cancel_requested: boolean;
          created_at: string;
          duration_ms: number | null;
          error: string | null;
          finished_at: string | null;
          heartbeat_at: string;
          id: string;
          kind: string;
          limit_seconds: number;
          result: Json | null;
          sql: string;
          status: string;
          user_id: string;
          worker: string | null;
        };
        Insert: {
          cancel_requested?: boolean;
          created_at?: string;
          duration_ms?: number | null;
          error?: string | null;
          finished_at?: string | null;
          heartbeat_at?: string;
          id: string;
          kind: string;
          limit_seconds: number;
          result?: Json | null;
          sql: string;
          status?: string;
          user_id: string;
          worker?: string | null;
        };
        Update: {
          cancel_requested?: boolean;
          created_at?: string;
          duration_ms?: number | null;
          error?: string | null;
          finished_at?: string | null;
          heartbeat_at?: string;
          id?: string;
          kind?: string;
          limit_seconds?: number;
          result?: Json | null;
          sql?: string;
          status?: string;
          user_id?: string;
          worker?: string | null;
        };
        Relationships: [];
      };
      lakehouse_table_policies: {
        Row: {
          created_at: string;
          id: string;
          mask_style: string;
          masked_columns: string[];
          row_filter: string | null;
          schema_name: string;
          table_name: string;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          id?: string;
          mask_style?: string;
          masked_columns?: string[];
          row_filter?: string | null;
          schema_name: string;
          table_name: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          mask_style?: string;
          masked_columns?: string[];
          row_filter?: string | null;
          schema_name?: string;
          table_name?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      lakehouse_tag_policies: {
        Row: {
          created_at: string;
          description: string | null;
          id: string;
          mask_style: string;
          row_filter: string | null;
          scope: string;
          tag: string;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          description?: string | null;
          id?: string;
          mask_style?: string;
          row_filter?: string | null;
          scope: string;
          tag: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          description?: string | null;
          id?: string;
          mask_style?: string;
          row_filter?: string | null;
          scope?: string;
          tag?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      mcp_app_keys: {
        Row: {
          app_id: string;
          created_at: string;
          expires_at: string | null;
          id: string;
          ip_allowlist: string[];
          is_active: boolean;
          is_internal: boolean;
          key_hash: string;
          key_prefix: string;
          last_used_at: string | null;
          last_used_ip: string | null;
          name: string;
          revoked_at: string | null;
          tool_allowlist: string[];
          updated_at: string;
          use_count: number;
          user_id: string;
        };
        Insert: {
          app_id: string;
          created_at?: string;
          expires_at?: string | null;
          id?: string;
          ip_allowlist?: string[];
          is_active?: boolean;
          is_internal?: boolean;
          key_hash: string;
          key_prefix: string;
          last_used_at?: string | null;
          last_used_ip?: string | null;
          name: string;
          revoked_at?: string | null;
          tool_allowlist?: string[];
          updated_at?: string;
          use_count?: number;
          user_id: string;
        };
        Update: {
          app_id?: string;
          created_at?: string;
          expires_at?: string | null;
          id?: string;
          ip_allowlist?: string[];
          is_active?: boolean;
          is_internal?: boolean;
          key_hash?: string;
          key_prefix?: string;
          last_used_at?: string | null;
          last_used_ip?: string | null;
          name?: string;
          revoked_at?: string | null;
          tool_allowlist?: string[];
          updated_at?: string;
          use_count?: number;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "mcp_app_keys_app_id_fkey";
            columns: ["app_id"];
            isOneToOne: false;
            referencedRelation: "mcp_apps";
            referencedColumns: ["id"];
          },
        ];
      };
      mcp_app_sessions: {
        Row: {
          app_id: string;
          created_at: string;
          id: string;
          key_id: string | null;
          last_seen_at: string;
          runtime_session_id: string | null;
          upstream_session_id: string | null;
        };
        Insert: {
          app_id: string;
          created_at?: string;
          id?: string;
          key_id?: string | null;
          last_seen_at?: string;
          runtime_session_id?: string | null;
          upstream_session_id?: string | null;
        };
        Update: {
          app_id?: string;
          created_at?: string;
          id?: string;
          key_id?: string | null;
          last_seen_at?: string;
          runtime_session_id?: string | null;
          upstream_session_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "mcp_app_sessions_app_id_fkey";
            columns: ["app_id"];
            isOneToOne: false;
            referencedRelation: "mcp_apps";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "mcp_app_sessions_key_id_fkey";
            columns: ["key_id"];
            isOneToOne: false;
            referencedRelation: "mcp_app_keys";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "mcp_app_sessions_runtime_session_id_fkey";
            columns: ["runtime_session_id"];
            isOneToOne: false;
            referencedRelation: "notebook_runtime_sessions";
            referencedColumns: ["id"];
          },
        ];
      };
      mcp_app_versions: {
        Row: {
          app_id: string;
          created_at: string;
          id: string;
          note: string | null;
          requirements: string;
          source_code: string;
          tools: Json;
          user_id: string;
          version: number;
        };
        Insert: {
          app_id: string;
          created_at?: string;
          id?: string;
          note?: string | null;
          requirements?: string;
          source_code?: string;
          tools?: Json;
          user_id: string;
          version: number;
        };
        Update: {
          app_id?: string;
          created_at?: string;
          id?: string;
          note?: string | null;
          requirements?: string;
          source_code?: string;
          tools?: Json;
          user_id?: string;
          version?: number;
        };
        Relationships: [
          {
            foreignKeyName: "mcp_app_versions_app_id_fkey";
            columns: ["app_id"];
            isOneToOne: false;
            referencedRelation: "mcp_apps";
            referencedColumns: ["id"];
          },
        ];
      };
      mcp_apps: {
        Row: {
          allowed_origins: string[];
          created_at: string;
          deploy_error: string | null;
          description: string;
          id: string;
          idle_ttl_minutes: number;
          is_public: boolean;
          keep_warm: boolean;
          last_deployed_at: string | null;
          name: string;
          registered_server_id: string | null;
          requested_egress_hosts: string[];
          requirements: string;
          secret_refs: string[];
          slug: string;
          source_code: string;
          status: string;
          tools: Json;
          tools_approved_at: string | null;
          tools_changed_at: string | null;
          tools_hash: string | null;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          allowed_origins?: string[];
          created_at?: string;
          deploy_error?: string | null;
          description?: string;
          id?: string;
          idle_ttl_minutes?: number;
          is_public?: boolean;
          keep_warm?: boolean;
          last_deployed_at?: string | null;
          name: string;
          registered_server_id?: string | null;
          requested_egress_hosts?: string[];
          requirements?: string;
          secret_refs?: string[];
          slug: string;
          source_code?: string;
          status?: string;
          tools?: Json;
          tools_approved_at?: string | null;
          tools_changed_at?: string | null;
          tools_hash?: string | null;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          allowed_origins?: string[];
          created_at?: string;
          deploy_error?: string | null;
          description?: string;
          id?: string;
          idle_ttl_minutes?: number;
          is_public?: boolean;
          keep_warm?: boolean;
          last_deployed_at?: string | null;
          name?: string;
          registered_server_id?: string | null;
          requested_egress_hosts?: string[];
          requirements?: string;
          secret_refs?: string[];
          slug?: string;
          source_code?: string;
          status?: string;
          tools?: Json;
          tools_approved_at?: string | null;
          tools_changed_at?: string | null;
          tools_hash?: string | null;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "mcp_apps_registered_server_id_fkey";
            columns: ["registered_server_id"];
            isOneToOne: false;
            referencedRelation: "mcp_servers";
            referencedColumns: ["id"];
          },
        ];
      };
      mcp_servers: {
        Row: {
          auth_token: string | null;
          auth_token_enc: Json | null;
          auth_type: string;
          created_at: string;
          description: string | null;
          endpoint: string;
          id: string;
          last_ping: string | null;
          name: string;
          status: string;
          tools: Json;
          tools_count: number;
          type: string;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          auth_token?: string | null;
          auth_token_enc?: Json | null;
          auth_type?: string;
          created_at?: string;
          description?: string | null;
          endpoint: string;
          id?: string;
          last_ping?: string | null;
          name: string;
          status?: string;
          tools?: Json;
          tools_count?: number;
          type?: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          auth_token?: string | null;
          auth_token_enc?: Json | null;
          auth_type?: string;
          created_at?: string;
          description?: string | null;
          endpoint?: string;
          id?: string;
          last_ping?: string | null;
          name?: string;
          status?: string;
          tools?: Json;
          tools_count?: number;
          type?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      messages: {
        Row: {
          content: string;
          conversation_id: string;
          created_at: string;
          id: string;
          metadata: Json | null;
          role: string;
          user_id: string;
        };
        Insert: {
          content: string;
          conversation_id: string;
          created_at?: string;
          id?: string;
          metadata?: Json | null;
          role: string;
          user_id: string;
        };
        Update: {
          content?: string;
          conversation_id?: string;
          created_at?: string;
          id?: string;
          metadata?: Json | null;
          role?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "messages_conversation_id_fkey";
            columns: ["conversation_id"];
            isOneToOne: false;
            referencedRelation: "conversations";
            referencedColumns: ["id"];
          },
        ];
      };
      ml_api_keys: {
        Row: {
          created_at: string;
          expires_at: string | null;
          id: string;
          is_active: boolean;
          key_hash: string;
          key_prefix: string;
          last_used_at: string | null;
          last_used_ip: string | null;
          model_id: string;
          name: string;
          revoked_at: string | null;
          scopes: string[];
          updated_at: string;
          use_count: number;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          expires_at?: string | null;
          id?: string;
          is_active?: boolean;
          key_hash: string;
          key_prefix: string;
          last_used_at?: string | null;
          last_used_ip?: string | null;
          model_id: string;
          name: string;
          revoked_at?: string | null;
          scopes?: string[];
          updated_at?: string;
          use_count?: number;
          user_id: string;
        };
        Update: {
          created_at?: string;
          expires_at?: string | null;
          id?: string;
          is_active?: boolean;
          key_hash?: string;
          key_prefix?: string;
          last_used_at?: string | null;
          last_used_ip?: string | null;
          model_id?: string;
          name?: string;
          revoked_at?: string | null;
          scopes?: string[];
          updated_at?: string;
          use_count?: number;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "ml_api_keys_model_id_fkey";
            columns: ["model_id"];
            isOneToOne: false;
            referencedRelation: "ml_models";
            referencedColumns: ["id"];
          },
        ];
      };
      ml_deployment_replicas: {
        Row: {
          created_at: string;
          deployment_id: string;
          endpoint: string | null;
          id: string;
          isvc_name: string | null;
          isvc_namespace: string | null;
          last_error: string | null;
          last_started_at: string | null;
          last_used_at: string | null;
          request_count: number;
          session_id: string | null;
          status: string;
          version_id: string | null;
          role: string;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          deployment_id: string;
          endpoint?: string | null;
          id?: string;
          isvc_name?: string | null;
          isvc_namespace?: string | null;
          last_error?: string | null;
          last_started_at?: string | null;
          last_used_at?: string | null;
          request_count?: number;
          session_id?: string | null;
          status?: string;
          version_id?: string | null;
          role?: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          deployment_id?: string;
          endpoint?: string | null;
          id?: string;
          isvc_name?: string | null;
          isvc_namespace?: string | null;
          last_error?: string | null;
          last_started_at?: string | null;
          last_used_at?: string | null;
          request_count?: number;
          session_id?: string | null;
          status?: string;
          version_id?: string | null;
          role?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "ml_deployment_replicas_deployment_id_fkey";
            columns: ["deployment_id"];
            isOneToOne: false;
            referencedRelation: "ml_deployments";
            referencedColumns: ["id"];
          },
        ];
      };
      ml_deployments: {
        Row: {
          created_at: string;
          id: string;
          idle_ttl_minutes: number;
          min_replicas: number;
          max_replicas: number;
          candidate_version_id: string | null;
          candidate_mode: string;
          candidate_started_at: string | null;
          shadow_requests: number;
          shadow_rows: number;
          shadow_agreed: number;
          shadow_errors: number;
          shadow_last_error: string | null;
          candidate_percent: number;
          canary_primary_requests: number;
          canary_primary_errors: number;
          canary_requests: number;
          canary_errors: number;
          canary_last_error: string | null;
          canary_rolled_back_at: string | null;
          canary_rollback_reason: string | null;
          scale_checked_at: string | null;
          scale_checked_count: number | null;
          last_scaled_at: string | null;
          last_scale_reason: string | null;
          keep_warm: boolean;
          last_error: string | null;
          last_started_at: string | null;
          last_used_at: string | null;
          model_id: string;
          request_count: number;
          status: string;
          updated_at: string;
          user_id: string;
          version_id: string | null;
        };
        Insert: {
          created_at?: string;
          id?: string;
          idle_ttl_minutes?: number;
          min_replicas?: number;
          max_replicas?: number;
          candidate_version_id?: string | null;
          candidate_mode?: string;
          candidate_started_at?: string | null;
          shadow_requests?: number;
          shadow_rows?: number;
          shadow_agreed?: number;
          shadow_errors?: number;
          shadow_last_error?: string | null;
          candidate_percent?: number;
          canary_primary_requests?: number;
          canary_primary_errors?: number;
          canary_requests?: number;
          canary_errors?: number;
          canary_last_error?: string | null;
          canary_rolled_back_at?: string | null;
          canary_rollback_reason?: string | null;
          scale_checked_at?: string | null;
          scale_checked_count?: number | null;
          last_scaled_at?: string | null;
          last_scale_reason?: string | null;
          keep_warm?: boolean;
          last_error?: string | null;
          last_started_at?: string | null;
          last_used_at?: string | null;
          model_id: string;
          request_count?: number;
          status?: string;
          updated_at?: string;
          user_id: string;
          version_id?: string | null;
        };
        Update: {
          created_at?: string;
          id?: string;
          idle_ttl_minutes?: number;
          min_replicas?: number;
          max_replicas?: number;
          candidate_version_id?: string | null;
          candidate_mode?: string;
          candidate_started_at?: string | null;
          shadow_requests?: number;
          shadow_rows?: number;
          shadow_agreed?: number;
          shadow_errors?: number;
          shadow_last_error?: string | null;
          candidate_percent?: number;
          canary_primary_requests?: number;
          canary_primary_errors?: number;
          canary_requests?: number;
          canary_errors?: number;
          canary_last_error?: string | null;
          canary_rolled_back_at?: string | null;
          canary_rollback_reason?: string | null;
          scale_checked_at?: string | null;
          scale_checked_count?: number | null;
          last_scaled_at?: string | null;
          last_scale_reason?: string | null;
          keep_warm?: boolean;
          last_error?: string | null;
          last_started_at?: string | null;
          last_used_at?: string | null;
          model_id?: string;
          request_count?: number;
          status?: string;
          updated_at?: string;
          user_id?: string;
          version_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "ml_deployments_model_id_fkey";
            columns: ["model_id"];
            isOneToOne: true;
            referencedRelation: "ml_models";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "ml_deployments_session_id_fkey";
            columns: ["session_id"];
            isOneToOne: false;
            referencedRelation: "notebook_runtime_sessions";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "ml_deployments_version_id_fkey";
            columns: ["version_id"];
            isOneToOne: false;
            referencedRelation: "ml_model_versions";
            referencedColumns: ["id"];
          },
        ];
      };
      ml_evaluations: {
        Row: {
          baseline_value: number | null;
          created_at: string;
          decay_ratio: number | null;
          error: string | null;
          extra: Json | null;
          id: string;
          matched_rows: number;
          metric_name: string;
          metric_value: number;
          model_id: string;
          prediction_id: string | null;
          source: string;
          window_days: number | null;
          scored_rows: number;
          user_id: string;
          verdict: string | null;
          version_id: string;
        };
        Insert: {
          baseline_value?: number | null;
          created_at?: string;
          decay_ratio?: number | null;
          error?: string | null;
          extra?: Json | null;
          id?: string;
          matched_rows: number;
          metric_name: string;
          metric_value: number;
          model_id: string;
          prediction_id?: string | null;
          source?: string;
          window_days?: number | null;
          scored_rows: number;
          user_id: string;
          verdict?: string | null;
          version_id: string;
        };
        Update: {
          baseline_value?: number | null;
          created_at?: string;
          decay_ratio?: number | null;
          error?: string | null;
          extra?: Json | null;
          id?: string;
          matched_rows?: number;
          metric_name?: string;
          metric_value?: number;
          model_id?: string;
          prediction_id?: string | null;
          source?: string;
          window_days?: number | null;
          scored_rows?: number;
          user_id?: string;
          verdict?: string | null;
          version_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "ml_evaluations_model_id_fkey";
            columns: ["model_id"];
            isOneToOne: false;
            referencedRelation: "ml_models";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "ml_evaluations_prediction_id_fkey";
            columns: ["prediction_id"];
            isOneToOne: false;
            referencedRelation: "ml_predictions";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "ml_evaluations_version_id_fkey";
            columns: ["version_id"];
            isOneToOne: false;
            referencedRelation: "ml_model_versions";
            referencedColumns: ["id"];
          },
        ];
      };
      ml_experiment_runs: {
        Row: {
          artifact_bytes: number | null;
          artifact_sha256: string | null;
          artifact_uri: string | null;
          duration_ms: number | null;
          error: string | null;
          experiment_id: string;
          finished_at: string | null;
          id: string;
          metrics: Json;
          name: string | null;
          notes: string | null;
          params: Json;
          registered_version_id: string | null;
          session_id: string | null;
          source: string;
          started_at: string;
          status: string;
          tags: string[];
          user_id: string;
        };
        Insert: {
          artifact_bytes?: number | null;
          artifact_sha256?: string | null;
          artifact_uri?: string | null;
          duration_ms?: number | null;
          error?: string | null;
          experiment_id: string;
          finished_at?: string | null;
          id?: string;
          metrics?: Json;
          name?: string | null;
          notes?: string | null;
          params?: Json;
          registered_version_id?: string | null;
          session_id?: string | null;
          source?: string;
          started_at?: string;
          status?: string;
          tags?: string[];
          user_id: string;
        };
        Update: {
          artifact_bytes?: number | null;
          artifact_sha256?: string | null;
          artifact_uri?: string | null;
          duration_ms?: number | null;
          error?: string | null;
          experiment_id?: string;
          finished_at?: string | null;
          id?: string;
          metrics?: Json;
          name?: string | null;
          notes?: string | null;
          params?: Json;
          registered_version_id?: string | null;
          session_id?: string | null;
          source?: string;
          started_at?: string;
          status?: string;
          tags?: string[];
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "ml_experiment_runs_experiment_id_fkey";
            columns: ["experiment_id"];
            isOneToOne: false;
            referencedRelation: "ml_experiments";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "ml_experiment_runs_registered_version_id_fkey";
            columns: ["registered_version_id"];
            isOneToOne: false;
            referencedRelation: "ml_model_versions";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "ml_experiment_runs_session_id_fkey";
            columns: ["session_id"];
            isOneToOne: false;
            referencedRelation: "notebook_runtime_sessions";
            referencedColumns: ["id"];
          },
        ];
      };
      ml_experiments: {
        Row: {
          created_at: string;
          description: string | null;
          id: string;
          model_id: string | null;
          name: string;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          description?: string | null;
          id?: string;
          model_id?: string | null;
          name: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          description?: string | null;
          id?: string;
          model_id?: string | null;
          name?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "ml_experiments_model_id_fkey";
            columns: ["model_id"];
            isOneToOne: false;
            referencedRelation: "ml_models";
            referencedColumns: ["id"];
          },
        ];
      };
      ml_model_versions: {
        Row: {
          algorithm: string | null;
          artifact_bytes: number | null;
          artifact_sha256: string | null;
          artifact_uri: string | null;
          config: Json;
          created_at: string;
          decision_threshold: number | null;
          decision_id: string | null;
          external: boolean;
          feature_importance: Json;
          feature_schema: Json;
          feature_stats: Json | null;
          forecast: Json | null;
          id: string;
          leaderboard: Json;
          metrics: Json;
          model_id: string;
          positive_label: string | null;
          stage: string;
          status: string;
          tracking: Json | null;
          trained_at: string | null;
          training_rows: number | null;
          training_sampled: boolean;
          training_snapshot_id: number | null;
          training_total_rows: number | null;
          user_id: string;
          version: number;
          warnings: Json;
        };
        Insert: {
          algorithm?: string | null;
          artifact_bytes?: number | null;
          artifact_sha256?: string | null;
          artifact_uri?: string | null;
          config?: Json;
          created_at?: string;
          decision_threshold?: number | null;
          decision_id?: string | null;
          external?: boolean;
          feature_importance?: Json;
          feature_schema?: Json;
          feature_stats?: Json | null;
          forecast?: Json | null;
          id?: string;
          leaderboard?: Json;
          metrics?: Json;
          model_id: string;
          stage?: string;
          status?: string;
          tracking?: Json | null;
          trained_at?: string | null;
          training_rows?: number | null;
          training_sampled?: boolean;
          training_snapshot_id?: number | null;
          training_total_rows?: number | null;
          user_id: string;
          version: number;
          warnings?: Json;
        };
        Update: {
          algorithm?: string | null;
          artifact_bytes?: number | null;
          artifact_sha256?: string | null;
          artifact_uri?: string | null;
          config?: Json;
          created_at?: string;
          decision_threshold?: number | null;
          decision_id?: string | null;
          external?: boolean;
          feature_importance?: Json;
          feature_schema?: Json;
          feature_stats?: Json | null;
          forecast?: Json | null;
          id?: string;
          leaderboard?: Json;
          metrics?: Json;
          model_id?: string;
          positive_label?: string | null;
          stage?: string;
          status?: string;
          tracking?: Json | null;
          trained_at?: string | null;
          training_rows?: number | null;
          training_sampled?: boolean;
          training_snapshot_id?: number | null;
          training_total_rows?: number | null;
          user_id?: string;
          version?: number;
          warnings?: Json;
        };
        Relationships: [
          {
            foreignKeyName: "ml_model_versions_model_id_fkey";
            columns: ["model_id"];
            isOneToOne: false;
            referencedRelation: "ml_models";
            referencedColumns: ["id"];
          },
        ];
      };
      ml_fairness_checks: {
        Row: {
          column_name: string;
          created_at: string;
          disparate_impact: number | null;
          equal_opportunity_gap: number | null;
          error: string | null;
          favourable_label: string | null;
          groups: Json;
          id: string;
          lowest_group: string | null;
          model_id: string;
          narrative: string | null;
          prediction_id: string;
          user_id: string;
          verdict: string | null;
          version_id: string;
        };
        Insert: {
          column_name: string;
          created_at?: string;
          disparate_impact?: number | null;
          equal_opportunity_gap?: number | null;
          error?: string | null;
          favourable_label?: string | null;
          groups?: Json;
          id?: string;
          lowest_group?: string | null;
          model_id: string;
          narrative?: string | null;
          prediction_id: string;
          user_id: string;
          verdict?: string | null;
          version_id: string;
        };
        Update: {
          column_name?: string;
          created_at?: string;
          disparate_impact?: number | null;
          equal_opportunity_gap?: number | null;
          error?: string | null;
          favourable_label?: string | null;
          groups?: Json;
          id?: string;
          lowest_group?: string | null;
          model_id?: string;
          positive_label?: string | null;
          narrative?: string | null;
          prediction_id?: string;
          user_id?: string;
          verdict?: string | null;
          version_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "ml_fairness_checks_model_id_fkey";
            columns: ["model_id"];
            isOneToOne: false;
            referencedRelation: "ml_models";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "ml_fairness_checks_prediction_id_fkey";
            columns: ["prediction_id"];
            isOneToOne: false;
            referencedRelation: "ml_predictions";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "ml_fairness_checks_version_id_fkey";
            columns: ["version_id"];
            isOneToOne: false;
            referencedRelation: "ml_model_versions";
            referencedColumns: ["id"];
          },
        ];
      };
      ml_models: {
        Row: {
          aggregation: string | null;
          contamination: number | null;
          created_at: string;
          description: string | null;
          feature_columns: string[] | null;
          feature_view_id: string | null;
          horizon: number | null;
          id: string;
          item_column: string | null;
          n_clusters: number | null;
          name: string;
          favourable_label: string | null;
          outcome_source: Json | null;
          sensitive_columns: string[] | null;
          series_column: string | null;
          period: string;
          prep: Json;
          production_version_id: string | null;
          promotion_approvers: string[] | null;
          rating_column: string | null;
          source: Json;
          target_column: string | null;
          task: string;
          time_column: string | null;
          tracking: Json | null;
          updated_at: string;
          user_column: string | null;
          user_id: string;
        };
        Insert: {
          aggregation?: string | null;
          contamination?: number | null;
          created_at?: string;
          description?: string | null;
          feature_columns?: string[] | null;
          feature_view_id?: string | null;
          horizon?: number | null;
          id?: string;
          item_column?: string | null;
          n_clusters?: number | null;
          name: string;
          favourable_label?: string | null;
          outcome_source?: Json | null;
          sensitive_columns?: string[] | null;
          series_column?: string | null;
          period?: string;
          prep?: Json;
          production_version_id?: string | null;
          promotion_approvers?: string[] | null;
          rating_column?: string | null;
          source: Json;
          target_column?: string | null;
          task: string;
          time_column?: string | null;
          tracking?: Json | null;
          updated_at?: string;
          user_column?: string | null;
          user_id: string;
        };
        Update: {
          aggregation?: string | null;
          contamination?: number | null;
          created_at?: string;
          description?: string | null;
          feature_columns?: string[] | null;
          feature_view_id?: string | null;
          horizon?: number | null;
          id?: string;
          item_column?: string | null;
          n_clusters?: number | null;
          name?: string;
          favourable_label?: string | null;
          outcome_source?: Json | null;
          sensitive_columns?: string[] | null;
          series_column?: string | null;
          period?: string;
          prep?: Json;
          production_version_id?: string | null;
          promotion_approvers?: string[] | null;
          rating_column?: string | null;
          source?: Json;
          target_column?: string | null;
          task?: string;
          time_column?: string | null;
          tracking?: Json | null;
          updated_at?: string;
          user_column?: string | null;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "ml_models_feature_view_id_fkey";
            columns: ["feature_view_id"];
            isOneToOne: false;
            referencedRelation: "feature_views";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "ml_models_production_version_fk";
            columns: ["production_version_id"];
            isOneToOne: false;
            referencedRelation: "ml_model_versions";
            referencedColumns: ["id"];
          },
        ];
      };
      ml_predictions: {
        Row: {
          api_key_id: string | null;
          created_at: string;
          decision_id: string | null;
          drift_score: number | null;
          error: string | null;
          finished_at: string | null;
          id: string;
          input: Json;
          kind: string;
          logs: string | null;
          model_id: string;
          output: Json | null;
          result: Json | null;
          row_count: number | null;
          session_id: string | null;
          started_at: string | null;
          status: string;
          user_id: string;
          version_id: string;
          via: string;
        };
        Insert: {
          api_key_id?: string | null;
          created_at?: string;
          decision_id?: string | null;
          drift_score?: number | null;
          error?: string | null;
          finished_at?: string | null;
          id?: string;
          input: Json;
          kind?: string;
          logs?: string | null;
          model_id: string;
          output?: Json | null;
          result?: Json | null;
          row_count?: number | null;
          session_id?: string | null;
          started_at?: string | null;
          status?: string;
          user_id: string;
          version_id: string;
          via?: string;
        };
        Update: {
          api_key_id?: string | null;
          created_at?: string;
          decision_id?: string | null;
          drift_score?: number | null;
          error?: string | null;
          finished_at?: string | null;
          id?: string;
          input?: Json;
          kind?: string;
          logs?: string | null;
          model_id?: string;
          output?: Json | null;
          result?: Json | null;
          row_count?: number | null;
          session_id?: string | null;
          started_at?: string | null;
          status?: string;
          user_id?: string;
          version_id?: string;
          via?: string;
        };
        Relationships: [
          {
            foreignKeyName: "ml_predictions_api_key_id_fkey";
            columns: ["api_key_id"];
            isOneToOne: false;
            referencedRelation: "ml_api_keys";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "ml_predictions_model_id_fkey";
            columns: ["model_id"];
            isOneToOne: false;
            referencedRelation: "ml_models";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "ml_predictions_version_id_fkey";
            columns: ["version_id"];
            isOneToOne: false;
            referencedRelation: "ml_model_versions";
            referencedColumns: ["id"];
          },
        ];
      };
      ml_traffic_daily: {
        Row: {
          version_id: string;
          day: string;
          model_id: string;
          user_id: string;
          requests: number;
          row_count: number;
          score: number | null;
          features: Json | null;
          checked_at: string;
        };
        Insert: {
          version_id: string;
          day: string;
          model_id: string;
          user_id: string;
          requests: number;
          row_count: number;
          score?: number | null;
          features?: Json | null;
          checked_at?: string;
        };
        Update: {
          version_id?: string;
          day?: string;
          model_id?: string;
          user_id?: string;
          requests?: number;
          row_count?: number;
          score?: number | null;
          features?: Json | null;
          checked_at?: string;
        };
        Relationships: [];
      };
      ml_outcomes: {
        Row: {
          prediction_id: string;
          row_index: number;
          model_id: string;
          version_id: string;
          user_id: string;
          api_key_id: string | null;
          reported_by: string | null;
          predicted: string;
          actual: string;
          received_at: string;
        };
        Insert: {
          prediction_id: string;
          row_index: number;
          model_id: string;
          version_id: string;
          user_id: string;
          api_key_id?: string | null;
          reported_by?: string | null;
          predicted: string;
          actual: string;
          received_at?: string;
        };
        Update: {
          prediction_id?: string;
          row_index?: number;
          model_id?: string;
          version_id?: string;
          user_id?: string;
          api_key_id?: string | null;
          reported_by?: string | null;
          predicted?: string;
          actual?: string;
          received_at?: string;
        };
        Relationships: [];
      };
      ml_traffic_checks: {
        Row: {
          version_id: string;
          model_id: string;
          user_id: string;
          checked_at: string;
          window_hours: number;
          requests: number;
          row_count: number;
          score: number | null;
          features: Json | null;
          owner_row_count: number;
          owner_score: number | null;
          alerted_at: string | null;
          missing: Json | null;
          missing_alerted_at: string | null;
        };
        Insert: {
          version_id: string;
          model_id: string;
          user_id: string;
          checked_at?: string;
          window_hours: number;
          requests: number;
          row_count: number;
          score?: number | null;
          features?: Json | null;
          owner_row_count?: number;
          owner_score?: number | null;
          alerted_at?: string | null;
          missing?: Json | null;
          missing_alerted_at?: string | null;
        };
        Update: {
          version_id?: string;
          model_id?: string;
          user_id?: string;
          checked_at?: string;
          window_hours?: number;
          requests?: number;
          row_count?: number;
          score?: number | null;
          features?: Json | null;
          owner_row_count?: number;
          owner_score?: number | null;
          alerted_at?: string | null;
          missing?: Json | null;
          missing_alerted_at?: string | null;
        };
        Relationships: [];
      };
      ml_schedules: {
        Row: {
          config: Json;
          created_at: string;
          cron_expr: string | null;
          evaluated_version_id: string | null;
          id: string;
          is_active: boolean;
          kind: string;
          last_error: string | null;
          last_ref_id: string | null;
          last_run_at: string | null;
          last_status: string | null;
          last_version_id: string | null;
          model_id: string;
          name: string;
          next_run_at: string | null;
          promote_if_better: boolean;
          schedule: string;
          timezone: string | null;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          config?: Json;
          created_at?: string;
          cron_expr?: string | null;
          evaluated_version_id?: string | null;
          id?: string;
          is_active?: boolean;
          kind: string;
          last_error?: string | null;
          last_ref_id?: string | null;
          last_run_at?: string | null;
          last_status?: string | null;
          last_version_id?: string | null;
          model_id: string;
          name: string;
          next_run_at?: string | null;
          promote_if_better?: boolean;
          schedule?: string;
          timezone?: string | null;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          config?: Json;
          created_at?: string;
          cron_expr?: string | null;
          evaluated_version_id?: string | null;
          id?: string;
          is_active?: boolean;
          kind?: string;
          last_error?: string | null;
          last_ref_id?: string | null;
          last_run_at?: string | null;
          last_status?: string | null;
          last_version_id?: string | null;
          model_id?: string;
          name?: string;
          next_run_at?: string | null;
          promote_if_better?: boolean;
          schedule?: string;
          timezone?: string | null;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "ml_schedules_evaluated_version_id_fkey";
            columns: ["evaluated_version_id"];
            isOneToOne: false;
            referencedRelation: "ml_model_versions";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "ml_schedules_last_version_id_fkey";
            columns: ["last_version_id"];
            isOneToOne: false;
            referencedRelation: "ml_model_versions";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "ml_schedules_model_id_fkey";
            columns: ["model_id"];
            isOneToOne: false;
            referencedRelation: "ml_models";
            referencedColumns: ["id"];
          },
        ];
      };
      ml_shadow_disagreements: {
        Row: {
          candidate_answer: string | null;
          candidate_version_id: string | null;
          created_at: string;
          deployment_id: string;
          id: string;
          model_id: string;
          primary_answer: string | null;
          primary_version_id: string | null;
        };
        Insert: {
          candidate_answer?: string | null;
          candidate_version_id?: string | null;
          created_at?: string;
          deployment_id: string;
          id?: string;
          model_id: string;
          primary_answer?: string | null;
          primary_version_id?: string | null;
        };
        Update: {
          candidate_answer?: string | null;
          candidate_version_id?: string | null;
          created_at?: string;
          deployment_id?: string;
          id?: string;
          model_id?: string;
          primary_answer?: string | null;
          primary_version_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "ml_shadow_disagreements_deployment_id_fkey";
            columns: ["deployment_id"];
            isOneToOne: false;
            referencedRelation: "ml_deployments";
            referencedColumns: ["id"];
          },
        ];
      };
      ml_training_jobs: {
        Row: {
          api_key_id: string | null;
          created_at: string;
          error: string | null;
          finished_at: string | null;
          id: string;
          logs: string | null;
          model_id: string;
          result: Json | null;
          session_id: string | null;
          shard_results: Json;
          shard_sessions: string[];
          phase: string;
          search_result: Json | null;
          parallel_algorithm: string | null;
          parallel_workers: number;
          parallel_rows: number | null;
          parallel_total_rows: number | null;
          parallel_parts: Json;
          shards: number;
          started_at: string | null;
          status: string;
          trigger: string;
          user_id: string;
          version_id: string;
        };
        Insert: {
          api_key_id?: string | null;
          created_at?: string;
          error?: string | null;
          finished_at?: string | null;
          id?: string;
          logs?: string | null;
          model_id: string;
          result?: Json | null;
          session_id?: string | null;
          shard_results?: Json;
          shard_sessions?: string[];
          phase?: string;
          search_result?: Json | null;
          parallel_algorithm?: string | null;
          parallel_workers?: number;
          parallel_rows?: number | null;
          parallel_total_rows?: number | null;
          parallel_parts?: Json;
          shards?: number;
          started_at?: string | null;
          status?: string;
          trigger?: string;
          user_id: string;
          version_id: string;
        };
        Update: {
          api_key_id?: string | null;
          created_at?: string;
          error?: string | null;
          finished_at?: string | null;
          id?: string;
          logs?: string | null;
          model_id?: string;
          result?: Json | null;
          session_id?: string | null;
          shard_results?: Json;
          shard_sessions?: string[];
          phase?: string;
          search_result?: Json | null;
          parallel_algorithm?: string | null;
          parallel_workers?: number;
          parallel_rows?: number | null;
          parallel_total_rows?: number | null;
          parallel_parts?: Json;
          shards?: number;
          started_at?: string | null;
          status?: string;
          trigger?: string;
          user_id?: string;
          version_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "ml_training_jobs_api_key_id_fkey";
            columns: ["api_key_id"];
            isOneToOne: false;
            referencedRelation: "ml_api_keys";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "ml_training_jobs_model_id_fkey";
            columns: ["model_id"];
            isOneToOne: false;
            referencedRelation: "ml_models";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "ml_training_jobs_version_id_fkey";
            columns: ["version_id"];
            isOneToOne: false;
            referencedRelation: "ml_model_versions";
            referencedColumns: ["id"];
          },
        ];
      };
      model_registry: {
        Row: {
          alias: string | null;
          capabilities: string[];
          context_length: number | null;
          created_at: string;
          description: string | null;
          developer: string;
          display_name: string;
          docs_url: string | null;
          id: string;
          last_seen_at: string;
          modality: string;
          model_id: string;
          output_max: number | null;
          provider_slug: string;
          raw: Json;
          source: string;
          updated_at: string;
        };
        Insert: {
          alias?: string | null;
          capabilities?: string[];
          context_length?: number | null;
          created_at?: string;
          description?: string | null;
          developer: string;
          display_name: string;
          docs_url?: string | null;
          id?: string;
          last_seen_at?: string;
          modality?: string;
          model_id: string;
          output_max?: number | null;
          provider_slug: string;
          raw?: Json;
          source?: string;
          updated_at?: string;
        };
        Update: {
          alias?: string | null;
          capabilities?: string[];
          context_length?: number | null;
          created_at?: string;
          description?: string | null;
          developer?: string;
          display_name?: string;
          docs_url?: string | null;
          id?: string;
          last_seen_at?: string;
          modality?: string;
          model_id?: string;
          output_max?: number | null;
          provider_slug?: string;
          raw?: Json;
          source?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      model_registry_meta: {
        Row: {
          id: number;
          last_sync_count: number | null;
          last_sync_error: string | null;
          last_sync_status: string | null;
          last_synced_at: string | null;
        };
        Insert: {
          id?: number;
          last_sync_count?: number | null;
          last_sync_error?: string | null;
          last_sync_status?: string | null;
          last_synced_at?: string | null;
        };
        Update: {
          id?: number;
          last_sync_count?: number | null;
          last_sync_error?: string | null;
          last_sync_status?: string | null;
          last_synced_at?: string | null;
        };
        Relationships: [];
      };
      notebook_api_keys: {
        Row: {
          created_at: string;
          entrypoint: string;
          expires_at: string | null;
          id: string;
          is_active: boolean;
          key_hash: string;
          key_prefix: string;
          last_used_at: string | null;
          last_used_ip: string | null;
          name: string;
          notebook_id: string;
          revoked_at: string | null;
          rotated_from: string | null;
          updated_at: string;
          use_count: number;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          entrypoint?: string;
          expires_at?: string | null;
          id?: string;
          is_active?: boolean;
          key_hash: string;
          key_prefix: string;
          last_used_at?: string | null;
          last_used_ip?: string | null;
          name: string;
          notebook_id: string;
          revoked_at?: string | null;
          rotated_from?: string | null;
          updated_at?: string;
          use_count?: number;
          user_id: string;
        };
        Update: {
          created_at?: string;
          entrypoint?: string;
          expires_at?: string | null;
          id?: string;
          is_active?: boolean;
          key_hash?: string;
          key_prefix?: string;
          last_used_at?: string | null;
          last_used_ip?: string | null;
          name?: string;
          notebook_id?: string;
          revoked_at?: string | null;
          rotated_from?: string | null;
          updated_at?: string;
          use_count?: number;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "notebook_api_keys_notebook_id_fkey";
            columns: ["notebook_id"];
            isOneToOne: false;
            referencedRelation: "user_python_notebooks";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "notebook_api_keys_rotated_from_fkey";
            columns: ["rotated_from"];
            isOneToOne: false;
            referencedRelation: "notebook_api_keys";
            referencedColumns: ["id"];
          },
        ];
      };
      notebook_git_versions: {
        Row: {
          branch: string;
          commit_sha: string;
          commit_url: string | null;
          content_hash: string;
          created_at: string;
          file_path: string;
          id: string;
          message: string;
          notebook_id: string;
          provider: string;
          repo: string;
          user_id: string;
        };
        Insert: {
          branch: string;
          commit_sha: string;
          commit_url?: string | null;
          content_hash: string;
          created_at?: string;
          file_path: string;
          id?: string;
          message: string;
          notebook_id: string;
          provider: string;
          repo: string;
          user_id: string;
        };
        Update: {
          branch?: string;
          commit_sha?: string;
          commit_url?: string | null;
          content_hash?: string;
          created_at?: string;
          file_path?: string;
          id?: string;
          message?: string;
          notebook_id?: string;
          provider?: string;
          repo?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "notebook_git_versions_notebook_id_fkey";
            columns: ["notebook_id"];
            isOneToOne: false;
            referencedRelation: "user_python_notebooks";
            referencedColumns: ["id"];
          },
        ];
      };
      notebook_runtime_grants: {
        Row: {
          created_at: string;
          created_by: string | null;
          id: string;
          principal_id: string;
          principal_type: string;
        };
        Insert: {
          created_at?: string;
          created_by?: string | null;
          id?: string;
          principal_id: string;
          principal_type: string;
        };
        Update: {
          created_at?: string;
          created_by?: string | null;
          id?: string;
          principal_id?: string;
          principal_type?: string;
        };
        Relationships: [];
      };
      notebook_runtime_secrets: {
        Row: {
          created_at: string;
          id: boolean;
          signing_secret: string;
        };
        Insert: {
          created_at?: string;
          id?: boolean;
          signing_secret: string;
        };
        Update: {
          created_at?: string;
          id?: boolean;
          signing_secret?: string;
        };
        Relationships: [];
      };
      notebook_runtime_sessions: {
        Row: {
          api_key_id: string | null;
          backend: string;
          bootstrap_env: Json | null;
          bootstrap_hash: string | null;
          bootstrap_used_at: string | null;
          container_ref: string | null;
          cpu_limit: string | null;
          created_at: string;
          endpoint: string | null;
          entrypoint: string | null;
          error: string | null;
          etl_run_id: string | null;
          expires_at: string | null;
          id: string;
          image: string | null;
          inputs: Json | null;
          kind: string;
          last_active_at: string;
          logs: string | null;
          mcp_app_id: string | null;
          mem_limit_mb: number | null;
          notebook_id: string | null;
          pending_reason: string | null;
          result: Json | null;
          started_at: string | null;
          status: string;
          stopped_at: string | null;
          user_id: string;
        };
        Insert: {
          api_key_id?: string | null;
          backend?: string;
          bootstrap_env?: Json | null;
          bootstrap_hash?: string | null;
          bootstrap_used_at?: string | null;
          container_ref?: string | null;
          cpu_limit?: string | null;
          created_at?: string;
          endpoint?: string | null;
          entrypoint?: string | null;
          error?: string | null;
          etl_run_id?: string | null;
          expires_at?: string | null;
          id?: string;
          image?: string | null;
          inputs?: Json | null;
          kind?: string;
          last_active_at?: string;
          logs?: string | null;
          mcp_app_id?: string | null;
          mem_limit_mb?: number | null;
          notebook_id?: string | null;
          pending_reason?: string | null;
          result?: Json | null;
          started_at?: string | null;
          status?: string;
          stopped_at?: string | null;
          user_id: string;
        };
        Update: {
          api_key_id?: string | null;
          backend?: string;
          bootstrap_env?: Json | null;
          bootstrap_hash?: string | null;
          bootstrap_used_at?: string | null;
          container_ref?: string | null;
          cpu_limit?: string | null;
          created_at?: string;
          endpoint?: string | null;
          entrypoint?: string | null;
          error?: string | null;
          etl_run_id?: string | null;
          expires_at?: string | null;
          id?: string;
          image?: string | null;
          inputs?: Json | null;
          kind?: string;
          last_active_at?: string;
          logs?: string | null;
          mcp_app_id?: string | null;
          mem_limit_mb?: number | null;
          notebook_id?: string | null;
          pending_reason?: string | null;
          result?: Json | null;
          started_at?: string | null;
          status?: string;
          stopped_at?: string | null;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "notebook_runtime_sessions_api_key_id_fkey";
            columns: ["api_key_id"];
            isOneToOne: false;
            referencedRelation: "notebook_api_keys";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "notebook_runtime_sessions_etl_run_id_fkey";
            columns: ["etl_run_id"];
            isOneToOne: false;
            referencedRelation: "etl_runs";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "notebook_runtime_sessions_mcp_app_id_fkey";
            columns: ["mcp_app_id"];
            isOneToOne: false;
            referencedRelation: "mcp_apps";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "notebook_runtime_sessions_notebook_id_fkey";
            columns: ["notebook_id"];
            isOneToOne: false;
            referencedRelation: "user_python_notebooks";
            referencedColumns: ["id"];
          },
        ];
      };
      notebook_runtime_settings: {
        Row: {
          default_model: string | null;
          ai_sql_cache_ttl_days: number | null;
          remote_function_hosts: string | null;
          remote_function_max_rows_per_statement: number | null;
          ai_sql_default_model: string | null;
          ai_sql_max_calls_per_statement: number | null;
          backend: string;
          batch_cpu_limit: string;
          batch_max_minutes: number;
          batch_mem_limit_mb: number;
          cell_timeout_seconds: number;
          cpu_limit: string;
          data_monitor_anomaly_sigma: number | null;
          data_monitors_per_sweep: number | null;
          sheets_max_cells: number | null;
          sheets_page_rows: number | null;
          sheets_upload_max_mb: number | null;
          sheets_import_max_sheets: number | null;
          sheets_export_max_rows: number | null;
          sheets_version_interval_minutes: number | null;
          sheets_versions_max: number | null;
          ontology_max_rows: number | null;
          ontology_max_spec_kb: number | null;
          sheets_assist_model: string | null;
          sheets_assist_per_minute: number | null;
          sheets_ai_fill_max_rows: number | null;
          default_image: string;
          document_vision_max_pages: number | null;
          document_vision_model: string | null;
          egress_allowlist: string[];
          etl_max_concurrent_runs_per_user: number | null;
          etl_pipelines_per_sweep: number | null;
          gateway_cache_max_temperature: number | null;
          gateway_cache_similarity: number | null;
          gateway_cache_ttl_hours: number | null;
          gateway_fallback_models: string[] | null;
          gateway_metrics_max_rows: number | null;
          gateway_rate_limit_per_min: number | null;
          id: boolean;
          idle_ttl_minutes: number;
          lakehouse_memory_limit: string | null;
          lakehouse_threads: number | null;
          lakehouse_query_timeout_seconds: number | null;
          lakehouse_write_timeout_seconds: number | null;
          max_sessions_per_user: number;
          max_sessions_total: number;
          mem_limit_mb: number;
          ml_artifact_max_mb: number | null;
          ml_decay_alert_ratio: number | null;
          ml_cv_min_holdout_rows: number | null;
          ml_parallel_min_rows: number | null;
          ml_drift_alert_psi: number | null;
          ml_fairness_min_ratio: number | null;
          ml_max_concurrent_trainings_per_user: number | null;
          ml_max_deployments_per_user: number | null;
          ml_max_deployments_total: number | null;
          ml_api_rate_limit_per_min: number | null;
          ml_evaluations_per_sweep: number | null;
          ml_explain_max_rows: number | null;
          ml_explain_top_k: number | null;
          ml_explain_batch_max_rows: number | null;
          ml_explain_batch_top_k: number | null;
          ml_explain_chunk_rows: number | null;
          ml_serve_target_rpm_per_replica: number | null;
          ml_serve_scale_cooldown_seconds: number | null;
          ml_import_max_mb: number | null;
          ml_predict_max_rows: number | null;
          ml_train_gpus: number | null;
          ml_train_max_rows: number | null;
          ml_serve_mem_limit_mb: number | null;
          ml_train_mem_limit_mb: number | null;
          ml_train_time_budget_minutes: number | null;
          ml_train_workers: number | null;
          pip_allowed: boolean;
          require_grant: boolean;
          sandbox_tmpfs_mb: number | null;
          server_runtime_enabled: boolean;
          session_max_minutes: number;
          spark_connect_url: string | null;
          spark_driver_mem_mb: number | null;
          spark_executor_cores: number | null;
          spark_executor_mem_mb: number | null;
          spark_executors: number | null;
          spark_image: string | null;
          spark_provider: string | null;
          updated_at: string;
        };
        Insert: {
          default_model?: string | null;
          ai_sql_cache_ttl_days?: number | null;
          remote_function_hosts?: string | null;
          remote_function_max_rows_per_statement?: number | null;
          ai_sql_default_model?: string | null;
          ai_sql_max_calls_per_statement?: number | null;
          backend?: string;
          batch_cpu_limit?: string;
          batch_max_minutes?: number;
          batch_mem_limit_mb?: number;
          cell_timeout_seconds?: number;
          cpu_limit?: string;
          data_monitor_anomaly_sigma?: number | null;
          data_monitors_per_sweep?: number | null;
          sheets_max_cells?: number | null;
          sheets_page_rows?: number | null;
          sheets_upload_max_mb?: number | null;
          sheets_import_max_sheets?: number | null;
          sheets_export_max_rows?: number | null;
          sheets_version_interval_minutes?: number | null;
          sheets_versions_max?: number | null;
          ontology_max_rows?: number | null;
          ontology_max_spec_kb?: number | null;
          sheets_assist_model?: string | null;
          sheets_assist_per_minute?: number | null;
          sheets_ai_fill_max_rows?: number | null;
          default_image?: string;
          document_vision_max_pages?: number | null;
          document_vision_model?: string | null;
          egress_allowlist?: string[];
          etl_max_concurrent_runs_per_user?: number | null;
          etl_pipelines_per_sweep?: number | null;
          gateway_cache_max_temperature?: number | null;
          gateway_cache_similarity?: number | null;
          gateway_cache_ttl_hours?: number | null;
          gateway_fallback_models?: string[] | null;
          gateway_metrics_max_rows?: number | null;
          gateway_rate_limit_per_min?: number | null;
          id?: boolean;
          idle_ttl_minutes?: number;
          lakehouse_memory_limit?: string | null;
          lakehouse_threads?: number | null;
          lakehouse_query_timeout_seconds?: number | null;
          lakehouse_write_timeout_seconds?: number | null;
          max_sessions_per_user?: number;
          max_sessions_total?: number;
          mem_limit_mb?: number;
          ml_artifact_max_mb?: number | null;
          ml_decay_alert_ratio?: number | null;
          ml_cv_min_holdout_rows?: number | null;
          ml_parallel_min_rows?: number | null;
          ml_drift_alert_psi?: number | null;
          ml_fairness_min_ratio?: number | null;
          ml_max_concurrent_trainings_per_user?: number | null;
          ml_max_deployments_per_user?: number | null;
          ml_max_deployments_total?: number | null;
          ml_api_rate_limit_per_min?: number | null;
          ml_evaluations_per_sweep?: number | null;
          ml_explain_max_rows?: number | null;
          ml_explain_top_k?: number | null;
          ml_explain_batch_max_rows?: number | null;
          ml_explain_batch_top_k?: number | null;
          ml_explain_chunk_rows?: number | null;
          ml_serve_target_rpm_per_replica?: number | null;
          ml_serve_scale_cooldown_seconds?: number | null;
          ml_import_max_mb?: number | null;
          ml_predict_max_rows?: number | null;
          ml_train_gpus?: number | null;
          ml_train_max_rows?: number | null;
          ml_serve_mem_limit_mb?: number | null;
          ml_train_mem_limit_mb?: number | null;
          ml_train_time_budget_minutes?: number | null;
          ml_train_workers?: number | null;
          pip_allowed?: boolean;
          require_grant?: boolean;
          sandbox_tmpfs_mb?: number | null;
          server_runtime_enabled?: boolean;
          session_max_minutes?: number;
          spark_connect_url?: string | null;
          spark_driver_mem_mb?: number | null;
          spark_executor_cores?: number | null;
          spark_executor_mem_mb?: number | null;
          spark_executors?: number | null;
          spark_image?: string | null;
          spark_provider?: string | null;
          updated_at?: string;
        };
        Update: {
          default_model?: string | null;
          ai_sql_cache_ttl_days?: number | null;
          remote_function_hosts?: string | null;
          remote_function_max_rows_per_statement?: number | null;
          ai_sql_default_model?: string | null;
          ai_sql_max_calls_per_statement?: number | null;
          backend?: string;
          batch_cpu_limit?: string;
          batch_max_minutes?: number;
          batch_mem_limit_mb?: number;
          cell_timeout_seconds?: number;
          cpu_limit?: string;
          data_monitor_anomaly_sigma?: number | null;
          data_monitors_per_sweep?: number | null;
          sheets_max_cells?: number | null;
          sheets_page_rows?: number | null;
          sheets_upload_max_mb?: number | null;
          sheets_import_max_sheets?: number | null;
          sheets_export_max_rows?: number | null;
          sheets_version_interval_minutes?: number | null;
          sheets_versions_max?: number | null;
          ontology_max_rows?: number | null;
          ontology_max_spec_kb?: number | null;
          sheets_assist_model?: string | null;
          sheets_assist_per_minute?: number | null;
          sheets_ai_fill_max_rows?: number | null;
          default_image?: string;
          document_vision_max_pages?: number | null;
          document_vision_model?: string | null;
          egress_allowlist?: string[];
          etl_max_concurrent_runs_per_user?: number | null;
          etl_pipelines_per_sweep?: number | null;
          gateway_cache_max_temperature?: number | null;
          gateway_cache_similarity?: number | null;
          gateway_cache_ttl_hours?: number | null;
          gateway_fallback_models?: string[] | null;
          gateway_metrics_max_rows?: number | null;
          gateway_rate_limit_per_min?: number | null;
          id?: boolean;
          idle_ttl_minutes?: number;
          lakehouse_memory_limit?: string | null;
          lakehouse_threads?: number | null;
          lakehouse_query_timeout_seconds?: number | null;
          lakehouse_write_timeout_seconds?: number | null;
          max_sessions_per_user?: number;
          max_sessions_total?: number;
          mem_limit_mb?: number;
          ml_artifact_max_mb?: number | null;
          ml_decay_alert_ratio?: number | null;
          ml_cv_min_holdout_rows?: number | null;
          ml_parallel_min_rows?: number | null;
          ml_drift_alert_psi?: number | null;
          ml_fairness_min_ratio?: number | null;
          ml_max_concurrent_trainings_per_user?: number | null;
          ml_max_deployments_per_user?: number | null;
          ml_max_deployments_total?: number | null;
          ml_api_rate_limit_per_min?: number | null;
          ml_evaluations_per_sweep?: number | null;
          ml_explain_max_rows?: number | null;
          ml_explain_top_k?: number | null;
          ml_explain_batch_max_rows?: number | null;
          ml_explain_batch_top_k?: number | null;
          ml_explain_chunk_rows?: number | null;
          ml_serve_target_rpm_per_replica?: number | null;
          ml_serve_scale_cooldown_seconds?: number | null;
          ml_import_max_mb?: number | null;
          ml_predict_max_rows?: number | null;
          ml_train_gpus?: number | null;
          ml_train_max_rows?: number | null;
          ml_serve_mem_limit_mb?: number | null;
          ml_train_mem_limit_mb?: number | null;
          ml_train_time_budget_minutes?: number | null;
          ml_train_workers?: number | null;
          pip_allowed?: boolean;
          require_grant?: boolean;
          sandbox_tmpfs_mb?: number | null;
          server_runtime_enabled?: boolean;
          session_max_minutes?: number;
          spark_connect_url?: string | null;
          spark_driver_mem_mb?: number | null;
          spark_executor_cores?: number | null;
          spark_executor_mem_mb?: number | null;
          spark_executors?: number | null;
          spark_image?: string | null;
          spark_provider?: string | null;
          updated_at?: string;
        };
        Relationships: [];
      };
      notifications: {
        Row: {
          body: string;
          created_at: string;
          id: string;
          kind: string;
          link: string | null;
          read_at: string | null;
          title: string;
          user_id: string;
        };
        Insert: {
          body?: string;
          created_at?: string;
          id?: string;
          kind?: string;
          link?: string | null;
          read_at?: string | null;
          title: string;
          user_id: string;
        };
        Update: {
          body?: string;
          created_at?: string;
          id?: string;
          kind?: string;
          link?: string | null;
          read_at?: string | null;
          title?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      // 20261121000000 (R515): what a person starred and opened last. Read and
      // written by its owner only; holds no names.
      object_marks: {
        Row: {
          kind: string;
          object_id: string;
          opened_at: string | null;
          starred_at: string | null;
          user_id: string;
        };
        Insert: {
          kind: string;
          object_id: string;
          opened_at?: string | null;
          starred_at?: string | null;
          user_id?: string;
        };
        Update: {
          kind?: string;
          object_id?: string;
          opened_at?: string | null;
          starred_at?: string | null;
          user_id?: string;
        };
        Relationships: [];
      };
      // 20261122000000 (R516): what was moved to the trash. No policy: read
      // only through my_trash(), written only by the trash functions.
      trash_items: {
        Row: {
          deleted_at: string;
          id: string;
          kind: string;
          links: Json;
          name: string;
          object_id: string;
          payload: Json;
          purge_after: string;
          row_count: number;
          user_id: string;
        };
        Insert: {
          deleted_at?: string;
          id?: string;
          kind: string;
          links?: Json;
          name?: string;
          object_id: string;
          payload: Json;
          purge_after: string;
          row_count: number;
          user_id: string;
        };
        Update: {
          deleted_at?: string;
          id?: string;
          kind?: string;
          links?: Json;
          name?: string;
          object_id?: string;
          payload?: Json;
          purge_after?: string;
          row_count?: number;
          user_id?: string;
        };
        Relationships: [];
      };
      // 20261126000000 (R529): when a person started each tutorial. Steps are
      // worked out from what they made since, never stored.
      workflow_repo_links: {
        Row: {
          local_hash: string;
          path: string;
          repo: string;
          repo_hash: string;
          synced_at: string;
          synced_by: string;
          synced_commit: string | null;
          user_id: string;
          workflow_id: string;
        };
        Insert: {
          local_hash: string;
          path: string;
          repo: string;
          repo_hash: string;
          synced_at?: string;
          synced_by: string;
          synced_commit?: string | null;
          user_id: string;
          workflow_id: string;
        };
        Update: {
          local_hash?: string;
          path?: string;
          repo?: string;
          repo_hash?: string;
          synced_at?: string;
          synced_by?: string;
          synced_commit?: string | null;
          user_id?: string;
          workflow_id?: string;
        };
        Relationships: [];
      };
      tutorial_runs: {
        Row: {
          finished_at: string | null;
          hidden: boolean;
          started_at: string;
          tutorial_id: string;
          user_id: string;
        };
        Insert: {
          finished_at?: string | null;
          hidden?: boolean;
          started_at?: string;
          tutorial_id: string;
          user_id?: string;
        };
        Update: {
          finished_at?: string | null;
          hidden?: boolean;
          started_at?: string;
          tutorial_id?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      // 20261231000000: seat licensing (src/lib/license). Service role only.
      license_state: {
        Row: {
          id: boolean;
          install_id: string;
          root_user_id: string | null;
          license_key: string | null;
          key_id: string | null;
          kind: string | null;
          licensee: string | null;
          seats: number | null;
          issued_at: string | null;
          expires_at: string | null;
          applied_at: string | null;
          applied_by: string | null;
          grace_until: string | null;
          reminder_sent_at: string | null;
          setting_problem: string | null;
          updated_at: string;
        };
        Insert: {
          id?: boolean;
          install_id?: string;
          root_user_id?: string | null;
          license_key?: string | null;
          key_id?: string | null;
          kind?: string | null;
          licensee?: string | null;
          seats?: number | null;
          issued_at?: string | null;
          expires_at?: string | null;
          applied_at?: string | null;
          applied_by?: string | null;
          grace_until?: string | null;
          reminder_sent_at?: string | null;
          setting_problem?: string | null;
          updated_at?: string;
        };
        Update: {
          id?: boolean;
          install_id?: string;
          root_user_id?: string | null;
          license_key?: string | null;
          key_id?: string | null;
          kind?: string | null;
          licensee?: string | null;
          seats?: number | null;
          issued_at?: string | null;
          expires_at?: string | null;
          applied_at?: string | null;
          applied_by?: string | null;
          grace_until?: string | null;
          reminder_sent_at?: string | null;
          setting_problem?: string | null;
          updated_at?: string;
        };
        Relationships: [];
      };
      license_seats: {
        Row: {
          user_id: string;
          since: string;
        };
        Insert: {
          user_id?: string;
          since?: string;
        };
        Update: {
          user_id?: string;
          since?: string;
        };
        Relationships: [];
      };
      otel_export_cursor: {
        Row: {
          last_id: string;
          last_ts: string;
          stream: string;
          updated_at: string;
        };
        Insert: {
          last_id?: string;
          last_ts?: string;
          stream: string;
          updated_at?: string;
        };
        Update: {
          last_id?: string;
          last_ts?: string;
          stream?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      profiles: {
        Row: {
          avatar_url: string | null;
          bio: string | null;
          created_at: string;
          designation: string | null;
          display_name: string | null;
          first_name: string | null;
          id: string;
          last_name: string | null;
          organization: string | null;
          role: string | null;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          avatar_url?: string | null;
          bio?: string | null;
          created_at?: string;
          designation?: string | null;
          display_name?: string | null;
          first_name?: string | null;
          id?: string;
          last_name?: string | null;
          organization?: string | null;
          role?: string | null;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          avatar_url?: string | null;
          bio?: string | null;
          created_at?: string;
          designation?: string | null;
          display_name?: string | null;
          first_name?: string | null;
          id?: string;
          last_name?: string | null;
          organization?: string | null;
          role?: string | null;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      provider_credentials: {
        Row: {
          config: Json;
          created_at: string;
          credentials: Json;
          default_model: string | null;
          id: string;
          is_active: boolean;
          label: string;
          last_test_error: string | null;
          last_test_status: string | null;
          last_tested_at: string | null;
          provider: string;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          config?: Json;
          created_at?: string;
          credentials?: Json;
          default_model?: string | null;
          id?: string;
          is_active?: boolean;
          label?: string;
          last_test_error?: string | null;
          last_test_status?: string | null;
          last_tested_at?: string | null;
          provider: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          config?: Json;
          created_at?: string;
          credentials?: Json;
          default_model?: string | null;
          id?: string;
          is_active?: boolean;
          label?: string;
          last_test_error?: string | null;
          last_test_status?: string | null;
          last_tested_at?: string | null;
          provider?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      // 20261127000000 (R531): one row per query, written by the server only.
      query_log: {
        Row: {
          id: string;
          user_id: string;
          actor_user_id: string | null;
          via: string;
          engine: string;
          connection_id: string | null;
          connection_name: string | null;
          sql: string;
          status: string;
          error: string | null;
          row_count: number | null;
          duration_ms: number | null;
          bytes_scanned: number | null;
          engine_query_id: string | null;
          cost_usd: number | null;
          cost_basis: string | null;
          ai_cost_usd: number | null;
          created_at: string;
          // 20261231020000: what it ran for (a dashboard, and the widget on it)
          source_id: string | null;
          source_item: string | null;
        };
        Insert: {
          id?: string;
          user_id: string;
          actor_user_id?: string | null;
          via: string;
          engine: string;
          connection_id?: string | null;
          connection_name?: string | null;
          sql: string;
          status: string;
          error?: string | null;
          row_count?: number | null;
          duration_ms?: number | null;
          bytes_scanned?: number | null;
          engine_query_id?: string | null;
          cost_usd?: number | null;
          cost_basis?: string | null;
          ai_cost_usd?: number | null;
          created_at?: string;
          source_id?: string | null;
          source_item?: string | null;
        };
        Update: {
          id?: string;
          user_id?: string;
          actor_user_id?: string | null;
          via?: string;
          engine?: string;
          connection_id?: string | null;
          connection_name?: string | null;
          sql?: string;
          status?: string;
          error?: string | null;
          row_count?: number | null;
          duration_ms?: number | null;
          bytes_scanned?: number | null;
          engine_query_id?: string | null;
          cost_usd?: number | null;
          cost_basis?: string | null;
          ai_cost_usd?: number | null;
          created_at?: string;
          source_id?: string | null;
          source_item?: string | null;
        };
        Relationships: [];
      };
      query_log_insights: {
        Row: {
          query_id: string;
          user_id: string;
          plan: string | null;
          plan_figures: Json | null;
          plan_how: string | null;
          explained_at: string | null;
          suggestion: Json | null;
          suggested_at: string | null;
          updated_at: string;
        };
        Insert: {
          query_id: string;
          user_id: string;
          plan?: string | null;
          plan_figures?: Json | null;
          plan_how?: string | null;
          explained_at?: string | null;
          suggestion?: Json | null;
          suggested_at?: string | null;
          updated_at?: string;
        };
        Update: {
          query_id?: string;
          user_id?: string;
          plan?: string | null;
          plan_figures?: Json | null;
          plan_how?: string | null;
          explained_at?: string | null;
          suggestion?: Json | null;
          suggested_at?: string | null;
          updated_at?: string;
        };
        Relationships: [];
      };
      rate_limit_hits: {
        Row: {
          at: string;
          bucket: string;
          id: number;
        };
        Insert: {
          at?: string;
          bucket: string;
          id?: number;
        };
        Update: {
          at?: string;
          bucket?: string;
          id?: number;
        };
        Relationships: [];
      };
      saas_stream_state: {
        Row: {
          connection_id: string;
          cursor_field: string | null;
          cursor_value: string | null;
          last_rows_seen: number;
          last_synced_at: string | null;
          stream: string;
          user_id: string;
        };
        Insert: {
          connection_id: string;
          cursor_field?: string | null;
          cursor_value?: string | null;
          last_rows_seen?: number;
          last_synced_at?: string | null;
          stream: string;
          user_id: string;
        };
        Update: {
          connection_id?: string;
          cursor_field?: string | null;
          cursor_value?: string | null;
          last_rows_seen?: number;
          last_synced_at?: string | null;
          stream?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      saas_connections: {
        Row: {
          config: Json;
          created_at: string;
          credentials_rotated_at: string | null;
          id: string;
          is_active: boolean;
          last_sync_error: string | null;
          last_sync_status: string | null;
          last_synced_at: string | null;
          last_test_error: string | null;
          last_test_status: string | null;
          last_tested_at: string | null;
          name: string;
          next_sync_at: string | null;
          provider: string;
          streams: Json;
          sync_schedule: string;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          config?: Json;
          created_at?: string;
          credentials_rotated_at?: string | null;
          id?: string;
          is_active?: boolean;
          last_sync_error?: string | null;
          last_sync_status?: string | null;
          last_synced_at?: string | null;
          last_test_error?: string | null;
          last_test_status?: string | null;
          last_tested_at?: string | null;
          name: string;
          next_sync_at?: string | null;
          provider: string;
          streams?: Json;
          sync_schedule?: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          config?: Json;
          created_at?: string;
          credentials_rotated_at?: string | null;
          id?: string;
          is_active?: boolean;
          last_sync_error?: string | null;
          last_sync_status?: string | null;
          last_synced_at?: string | null;
          last_test_error?: string | null;
          last_test_status?: string | null;
          last_tested_at?: string | null;
          name?: string;
          next_sync_at?: string | null;
          provider?: string;
          streams?: Json;
          sync_schedule?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      schema_registries: {
        Row: {
          id: string;
          user_id: string;
          name: string;
          description: string;
          default_compatibility: string;
          kind: string;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          name: string;
          description?: string;
          default_compatibility?: string;
          kind?: string;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          user_id?: string;
          name?: string;
          description?: string;
          default_compatibility?: string;
          kind?: string;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      schema_registry_connections: {
        Row: {
          registry_id: string;
          url: string;
          auth: string;
          username_secret: string;
          password_secret: string;
          token_secret: string;
          allow_writes: boolean;
          checked_at: string | null;
          check_error: string | null;
          subjects: number | null;
          compatibility: string | null;
          updated_at: string;
        };
        Insert: {
          registry_id: string;
          url: string;
          auth?: string;
          username_secret?: string;
          password_secret?: string;
          token_secret?: string;
          allow_writes?: boolean;
          checked_at?: string | null;
          check_error?: string | null;
          subjects?: number | null;
          compatibility?: string | null;
          updated_at?: string;
        };
        Update: {
          registry_id?: string;
          url?: string;
          auth?: string;
          username_secret?: string;
          password_secret?: string;
          token_secret?: string;
          allow_writes?: boolean;
          checked_at?: string | null;
          check_error?: string | null;
          subjects?: number | null;
          compatibility?: string | null;
          updated_at?: string;
        };
        Relationships: [];
      };
      schema_registry_schemas: {
        Row: {
          id: string;
          registry_id: string;
          name: string;
          format: string;
          compatibility: string;
          read_only: boolean;
          checkpoint: number;
          description: string;
          created_by: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          registry_id: string;
          name: string;
          format: string;
          compatibility?: string;
          read_only?: boolean;
          checkpoint?: number;
          description?: string;
          created_by?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Update: {
          id?: string;
          registry_id?: string;
          name?: string;
          format?: string;
          compatibility?: string;
          read_only?: boolean;
          checkpoint?: number;
          description?: string;
          created_by?: string | null;
          created_at?: string;
          updated_at?: string;
        };
        Relationships: [];
      };
      schema_registry_versions: {
        Row: {
          id: string;
          schema_id: string;
          registry_id: string;
          status: string;
          version: number | null;
          global_id: number | null;
          definition: string;
          refs: Json;
          fingerprint: string;
          reason: string | null;
          attempts: number;
          metadata: Json;
          created_by: string | null;
          created_via: string;
          created_at: string;
          last_attempt_at: string;
          deleted_at: string | null;
        };
        Insert: {
          id?: string;
          schema_id: string;
          registry_id: string;
          status: string;
          version?: number | null;
          global_id?: number | null;
          definition: string;
          refs?: Json;
          fingerprint: string;
          reason?: string | null;
          attempts?: number;
          metadata?: Json;
          created_by?: string | null;
          created_via?: string;
          created_at?: string;
          last_attempt_at?: string;
          deleted_at?: string | null;
        };
        Update: {
          id?: string;
          schema_id?: string;
          registry_id?: string;
          status?: string;
          version?: number | null;
          global_id?: number | null;
          definition?: string;
          refs?: Json;
          fingerprint?: string;
          reason?: string | null;
          attempts?: number;
          metadata?: Json;
          created_by?: string | null;
          created_via?: string;
          created_at?: string;
          last_attempt_at?: string;
          deleted_at?: string | null;
        };
        Relationships: [];
      };
      semantic_model_versions: {
        Row: {
          changed_by: string | null;
          created_at: string;
          definition: Json;
          id: string;
          model_id: string;
          user_id: string;
        };
        Insert: {
          changed_by?: string | null;
          created_at?: string;
          definition: Json;
          id?: string;
          model_id: string;
          user_id: string;
        };
        Update: {
          changed_by?: string | null;
          created_at?: string;
          definition?: Json;
          id?: string;
          model_id?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "semantic_model_versions_model_id_fkey";
            columns: ["model_id"];
            isOneToOne: false;
            referencedRelation: "semantic_models";
            referencedColumns: ["id"];
          },
        ];
      };
      semantic_models: {
        Row: {
          assertions: Json;
          calendar: Json | null;
          certified_at: string | null;
          certified_by: string | null;
          connection_id: string | null;
          created_at: string;
          description: string | null;
          dimensions: Json;
          fiscal_year_start_month: number | null;
          hierarchies: Json;
          id: string;
          joins: Json;
          label: string | null;
          metrics: Json;
          name: string;
          parameters: Json;
          primary_key: string | null;
          rollups: Json | null;
          source_kind: string;
          source_table: string;
          status: string;
          table_id: string | null;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          assertions?: Json;
          calendar?: Json | null;
          certified_at?: string | null;
          certified_by?: string | null;
          connection_id?: string | null;
          created_at?: string;
          description?: string | null;
          dimensions?: Json;
          fiscal_year_start_month?: number | null;
          hierarchies?: Json;
          id?: string;
          joins?: Json;
          label?: string | null;
          metrics?: Json;
          name: string;
          parameters?: Json;
          primary_key?: string | null;
          rollups?: Json | null;
          source_kind: string;
          source_table: string;
          status?: string;
          table_id?: string | null;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          assertions?: Json;
          calendar?: Json | null;
          certified_at?: string | null;
          certified_by?: string | null;
          connection_id?: string | null;
          created_at?: string;
          description?: string | null;
          dimensions?: Json;
          fiscal_year_start_month?: number | null;
          hierarchies?: Json;
          id?: string;
          joins?: Json;
          label?: string | null;
          metrics?: Json;
          name?: string;
          parameters?: Json;
          primary_key?: string | null;
          rollups?: Json | null;
          source_kind?: string;
          source_table?: string;
          status?: string;
          table_id?: string | null;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "semantic_models_connection_id_fkey";
            columns: ["connection_id"];
            isOneToOne: false;
            referencedRelation: "data_warehouse_connections";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "semantic_models_table_id_fkey";
            columns: ["table_id"];
            isOneToOne: false;
            referencedRelation: "user_data_tables";
            referencedColumns: ["id"];
          },
        ];
      };
      sheet_tabs: {
        Row: {
          created_at: string;
          grid: Json;
          id: string;
          kind: string;
          name: string;
          position: number;
          table_config: Json | null;
          updated_at: string;
          user_id: string;
          version: number;
          workbook_id: string;
        };
        Insert: {
          created_at?: string;
          grid?: Json;
          id?: string;
          kind: string;
          name: string;
          position?: number;
          table_config?: Json | null;
          updated_at?: string;
          user_id: string;
          version?: number;
          workbook_id: string;
        };
        Update: {
          created_at?: string;
          grid?: Json;
          id?: string;
          kind?: string;
          name?: string;
          position?: number;
          table_config?: Json | null;
          updated_at?: string;
          user_id?: string;
          version?: number;
          workbook_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "sheet_tabs_workbook_id_fkey";
            columns: ["workbook_id"];
            isOneToOne: false;
            referencedRelation: "sheet_workbooks";
            referencedColumns: ["id"];
          },
        ];
      };
      sheet_workbook_previews: {
        Row: {
          preview: Json;
          updated_at: string;
          user_id: string;
          workbook_id: string;
        };
        Insert: {
          preview: Json;
          updated_at?: string;
          user_id: string;
          workbook_id: string;
        };
        Update: {
          preview?: Json;
          updated_at?: string;
          user_id?: string;
          workbook_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "sheet_workbook_previews_workbook_id_fkey";
            columns: ["workbook_id"];
            isOneToOne: true;
            referencedRelation: "sheet_workbooks";
            referencedColumns: ["id"];
          },
        ];
      };
      sheet_workbook_shares: {
        Row: {
          created_at: string;
          created_by: string | null;
          hidden_sheets: string[] | null;
          id: string;
          principal_id: string;
          principal_type: string;
          role: string;
          row_filters: Json | null;
          updated_at: string;
          workbook_id: string;
        };
        Insert: {
          created_at?: string;
          created_by?: string | null;
          hidden_sheets?: string[] | null;
          id?: string;
          principal_id: string;
          principal_type: string;
          role: string;
          row_filters?: Json | null;
          updated_at?: string;
          workbook_id: string;
        };
        Update: {
          created_at?: string;
          created_by?: string | null;
          hidden_sheets?: string[] | null;
          id?: string;
          principal_id?: string;
          principal_type?: string;
          role?: string;
          row_filters?: Json | null;
          updated_at?: string;
          workbook_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "sheet_workbook_shares_workbook_id_fkey";
            columns: ["workbook_id"];
            isOneToOne: false;
            referencedRelation: "sheet_workbooks";
            referencedColumns: ["id"];
          },
        ];
      };
      sheet_workbook_versions: {
        Row: {
          created_at: string;
          created_by: string | null;
          id: string;
          kind: string;
          label: string | null;
          sheet_count: number;
          names: Json | null;
          size_bytes: number;
          snapshot: Json;
          user_id: string;
          workbook_id: string;
        };
        Insert: {
          created_at?: string;
          created_by?: string | null;
          id?: string;
          kind: string;
          label?: string | null;
          sheet_count?: number;
          names?: Json | null;
          size_bytes?: number;
          snapshot: Json;
          user_id: string;
          workbook_id: string;
        };
        Update: {
          created_at?: string;
          created_by?: string | null;
          id?: string;
          kind?: string;
          label?: string | null;
          sheet_count?: number;
          names?: Json | null;
          size_bytes?: number;
          snapshot?: Json;
          user_id?: string;
          workbook_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "sheet_workbook_versions_workbook_id_fkey";
            columns: ["workbook_id"];
            isOneToOne: false;
            referencedRelation: "sheet_workbooks";
            referencedColumns: ["id"];
          },
        ];
      };
      sheet_workbooks: {
        Row: {
          created_at: string;
          description: string | null;
          id: string;
          name: string;
          names: Json;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          description?: string | null;
          id?: string;
          name: string;
          names?: Json;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          description?: string | null;
          id?: string;
          name?: string;
          names?: Json;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      slack_command_routes: {
        Row: {
          command: string;
          created_at: string;
          id: string;
          is_active: boolean;
          target_id: string;
          target_type: string;
          updated_at: string;
          user_id: string;
          workspace_id: string;
        };
        Insert: {
          command: string;
          created_at?: string;
          id?: string;
          is_active?: boolean;
          target_id: string;
          target_type: string;
          updated_at?: string;
          user_id: string;
          workspace_id: string;
        };
        Update: {
          command?: string;
          created_at?: string;
          id?: string;
          is_active?: boolean;
          target_id?: string;
          target_type?: string;
          updated_at?: string;
          user_id?: string;
          workspace_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "slack_command_routes_workspace_id_fkey";
            columns: ["workspace_id"];
            isOneToOne: false;
            referencedRelation: "slack_workspaces";
            referencedColumns: ["id"];
          },
        ];
      };
      slack_workspaces: {
        Row: {
          analyst_id: string | null;
          bot_token_enc: Json | null;
          created_at: string;
          id: string;
          is_active: boolean;
          last_command_at: string | null;
          last_error: string | null;
          last_event_at: string | null;
          mention_target_id: string | null;
          mention_target_type: string | null;
          signing_secret_enc: Json | null;
          team_id: string;
          team_name: string | null;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          analyst_id?: string | null;
          bot_token_enc?: Json | null;
          created_at?: string;
          id?: string;
          is_active?: boolean;
          last_command_at?: string | null;
          last_error?: string | null;
          last_event_at?: string | null;
          mention_target_id?: string | null;
          mention_target_type?: string | null;
          signing_secret_enc?: Json | null;
          team_id: string;
          team_name?: string | null;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          analyst_id?: string | null;
          bot_token_enc?: Json | null;
          created_at?: string;
          id?: string;
          is_active?: boolean;
          last_command_at?: string | null;
          last_error?: string | null;
          last_event_at?: string | null;
          mention_target_id?: string | null;
          mention_target_type?: string | null;
          signing_secret_enc?: Json | null;
          team_id?: string;
          team_name?: string | null;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "slack_workspaces_analyst_id_fkey";
            columns: ["analyst_id"];
            isOneToOne: false;
            referencedRelation: "ai_analysts";
            referencedColumns: ["id"];
          },
        ];
      };
      sql_model_runs: {
        Row: {
          duration_ms: number | null;
          error: string | null;
          finished_at: string | null;
          id: string;
          models: Json;
          selected: string[];
          started_at: string;
          status: string;
          trigger: string;
          user_id: string;
        };
        Insert: {
          duration_ms?: number | null;
          error?: string | null;
          finished_at?: string | null;
          id?: string;
          models?: Json;
          selected?: string[];
          started_at?: string;
          status?: string;
          trigger: string;
          user_id: string;
        };
        Update: {
          duration_ms?: number | null;
          error?: string | null;
          finished_at?: string | null;
          id?: string;
          models?: Json;
          selected?: string[];
          started_at?: string;
          status?: string;
          trigger?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      sql_models: {
        Row: {
          built_at_snapshot: number | null;
          created_at: string;
          cron_expr: string | null;
          definition_changed_at: string | null;
          description: string | null;
          fresh_within_minutes: number | null;
          id: string;
          is_active: boolean;
          last_duration_ms: number | null;
          last_error: string | null;
          last_row_count: number | null;
          last_run_at: string | null;
          last_status: string | null;
          lookback_hours: number;
          materialization: string;
          name: string;
          next_run_at: string | null;
          schedule: string;
          schema_name: string;
          sql: string;
          tags: string[];
          tests: Json;
          timezone: string;
          unique_key: string[];
          updated_at: string;
          updated_column: string | null;
          user_id: string;
        };
        Insert: {
          built_at_snapshot?: number | null;
          created_at?: string;
          cron_expr?: string | null;
          definition_changed_at?: string | null;
          description?: string | null;
          fresh_within_minutes?: number | null;
          id?: string;
          is_active?: boolean;
          last_duration_ms?: number | null;
          last_error?: string | null;
          last_row_count?: number | null;
          last_run_at?: string | null;
          last_status?: string | null;
          lookback_hours?: number;
          materialization?: string;
          name: string;
          next_run_at?: string | null;
          schedule?: string;
          schema_name: string;
          sql: string;
          tags?: string[];
          tests?: Json;
          timezone?: string;
          unique_key?: string[];
          updated_at?: string;
          updated_column?: string | null;
          user_id: string;
        };
        Update: {
          built_at_snapshot?: number | null;
          created_at?: string;
          cron_expr?: string | null;
          definition_changed_at?: string | null;
          description?: string | null;
          fresh_within_minutes?: number | null;
          id?: string;
          is_active?: boolean;
          last_duration_ms?: number | null;
          last_error?: string | null;
          last_row_count?: number | null;
          last_run_at?: string | null;
          last_status?: string | null;
          lookback_hours?: number;
          materialization?: string;
          name?: string;
          next_run_at?: string | null;
          schedule?: string;
          schema_name?: string;
          sql?: string;
          tags?: string[];
          tests?: Json;
          timezone?: string;
          unique_key?: string[];
          updated_at?: string;
          updated_column?: string | null;
          user_id?: string;
        };
        Relationships: [];
      };
      sql_query_history: {
        Row: {
          connection_id: string | null;
          connection_name: string | null;
          created_at: string;
          duration_ms: number | null;
          error: string | null;
          id: string;
          row_count: number | null;
          source: string;
          sql: string;
          user_id: string;
        };
        Insert: {
          connection_id?: string | null;
          connection_name?: string | null;
          created_at?: string;
          duration_ms?: number | null;
          error?: string | null;
          id?: string;
          row_count?: number | null;
          source?: string;
          sql: string;
          user_id: string;
        };
        Update: {
          connection_id?: string | null;
          connection_name?: string | null;
          created_at?: string;
          duration_ms?: number | null;
          error?: string | null;
          id?: string;
          row_count?: number | null;
          source?: string;
          sql?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      suppressed_emails: {
        Row: {
          created_at: string;
          email: string;
          id: string;
          metadata: Json | null;
          reason: string;
        };
        Insert: {
          created_at?: string;
          email: string;
          id?: string;
          metadata?: Json | null;
          reason: string;
        };
        Update: {
          created_at?: string;
          email?: string;
          id?: string;
          metadata?: Json | null;
          reason?: string;
        };
        Relationships: [];
      };
      swarm_api_keys: {
        Row: {
          callback_url: string | null;
          created_at: string;
          expires_at: string | null;
          id: string;
          is_active: boolean;
          key_hash: string;
          key_prefix: string;
          last_used_at: string | null;
          last_used_ip: string | null;
          name: string;
          reject_approvals: boolean;
          revoked_at: string | null;
          rotated_from: string | null;
          scopes: string[];
          swarm_id: string;
          updated_at: string;
          use_count: number;
          user_id: string;
          webhook_secret: string | null;
        };
        Insert: {
          callback_url?: string | null;
          created_at?: string;
          expires_at?: string | null;
          id?: string;
          is_active?: boolean;
          key_hash: string;
          key_prefix: string;
          last_used_at?: string | null;
          last_used_ip?: string | null;
          name: string;
          reject_approvals?: boolean;
          revoked_at?: string | null;
          rotated_from?: string | null;
          scopes?: string[];
          swarm_id: string;
          updated_at?: string;
          use_count?: number;
          user_id: string;
          webhook_secret?: string | null;
        };
        Update: {
          callback_url?: string | null;
          created_at?: string;
          expires_at?: string | null;
          id?: string;
          is_active?: boolean;
          key_hash?: string;
          key_prefix?: string;
          last_used_at?: string | null;
          last_used_ip?: string | null;
          name?: string;
          reject_approvals?: boolean;
          revoked_at?: string | null;
          rotated_from?: string | null;
          scopes?: string[];
          swarm_id?: string;
          updated_at?: string;
          use_count?: number;
          user_id?: string;
          webhook_secret?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "swarm_api_keys_rotated_from_fkey";
            columns: ["rotated_from"];
            isOneToOne: false;
            referencedRelation: "swarm_api_keys";
            referencedColumns: ["id"];
          },
          {
            foreignKeyName: "swarm_api_keys_swarm_id_fkey";
            columns: ["swarm_id"];
            isOneToOne: false;
            referencedRelation: "swarms";
            referencedColumns: ["id"];
          },
        ];
      };
      swarm_chats: {
        Row: {
          created_at: string;
          id: string;
          messages: Json;
          state: Json;
          swarm_id: string;
          title: string;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          id?: string;
          messages?: Json;
          state?: Json;
          swarm_id: string;
          title?: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          messages?: Json;
          state?: Json;
          swarm_id?: string;
          title?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "swarm_chats_swarm_id_fkey";
            columns: ["swarm_id"];
            isOneToOne: false;
            referencedRelation: "swarms";
            referencedColumns: ["id"];
          },
        ];
      };
      swarm_components: {
        Row: {
          category: string;
          code: string;
          created_at: string;
          description: string;
          id: string;
          name: string;
          params: Json;
          updated_at: string;
          user_id: string;
          version: number;
        };
        Insert: {
          category?: string;
          code?: string;
          created_at?: string;
          description?: string;
          id?: string;
          name: string;
          params?: Json;
          updated_at?: string;
          user_id: string;
          version?: number;
        };
        Update: {
          category?: string;
          code?: string;
          created_at?: string;
          description?: string;
          id?: string;
          name?: string;
          params?: Json;
          updated_at?: string;
          user_id?: string;
          version?: number;
        };
        Relationships: [];
      };
      swarm_run_checkpoints: {
        Row: {
          completed_node_ids: string[];
          created_at: string;
          ctx: Json;
          dead_edge_ids: string[];
          depth: number;
          last_output: string;
          level_index: number;
          run_id: string;
          skipped_node_ids: string[];
          source: string;
          suspended_at: string | null;
          suspended_node_id: string | null;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          completed_node_ids?: string[];
          created_at?: string;
          ctx?: Json;
          dead_edge_ids?: string[];
          depth?: number;
          last_output?: string;
          level_index?: number;
          run_id: string;
          skipped_node_ids?: string[];
          source?: string;
          suspended_at?: string | null;
          suspended_node_id?: string | null;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          completed_node_ids?: string[];
          created_at?: string;
          ctx?: Json;
          dead_edge_ids?: string[];
          depth?: number;
          last_output?: string;
          level_index?: number;
          run_id?: string;
          skipped_node_ids?: string[];
          source?: string;
          suspended_at?: string | null;
          suspended_node_id?: string | null;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "swarm_run_checkpoints_run_id_fkey";
            columns: ["run_id"];
            isOneToOne: true;
            referencedRelation: "swarm_runs";
            referencedColumns: ["id"];
          },
        ];
      };
      swarm_run_edges: {
        Row: {
          bytes: number;
          created_at: string;
          id: string;
          payload_preview: string | null;
          run_id: string;
          source_node_id: string;
          source_step_id: string | null;
          target_node_id: string;
          target_step_id: string | null;
          user_id: string;
        };
        Insert: {
          bytes?: number;
          created_at?: string;
          id?: string;
          payload_preview?: string | null;
          run_id: string;
          source_node_id: string;
          source_step_id?: string | null;
          target_node_id: string;
          target_step_id?: string | null;
          user_id: string;
        };
        Update: {
          bytes?: number;
          created_at?: string;
          id?: string;
          payload_preview?: string | null;
          run_id?: string;
          source_node_id?: string;
          source_step_id?: string | null;
          target_node_id?: string;
          target_step_id?: string | null;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "swarm_run_edges_run_id_fkey";
            columns: ["run_id"];
            isOneToOne: false;
            referencedRelation: "swarm_runs";
            referencedColumns: ["id"];
          },
        ];
      };
      swarm_run_idempotency: {
        Row: {
          api_key_id: string;
          completed_at: string | null;
          created_at: string;
          id: string;
          idempotency_key: string;
          request_hash: string;
          response: Json | null;
          run_id: string | null;
          status: string;
        };
        Insert: {
          api_key_id: string;
          completed_at?: string | null;
          created_at?: string;
          id?: string;
          idempotency_key: string;
          request_hash: string;
          response?: Json | null;
          run_id?: string | null;
          status?: string;
        };
        Update: {
          api_key_id?: string;
          completed_at?: string | null;
          created_at?: string;
          id?: string;
          idempotency_key?: string;
          request_hash?: string;
          response?: Json | null;
          run_id?: string | null;
          status?: string;
        };
        Relationships: [
          {
            foreignKeyName: "swarm_run_idempotency_api_key_id_fkey";
            columns: ["api_key_id"];
            isOneToOne: false;
            referencedRelation: "swarm_api_keys";
            referencedColumns: ["id"];
          },
        ];
      };
      swarm_run_steps: {
        Row: {
          agent_id: string | null;
          cost_usd: number;
          created_at: string;
          data_extractions: Json;
          error_message: string | null;
          finished_at: string | null;
          id: string;
          input: Json;
          latency_ms: number;
          llm_model: string | null;
          llm_provider: string | null;
          memory_used: Json;
          node_id: string;
          node_kind: string;
          node_label: string | null;
          output: string | null;
          parent_step_id: string | null;
          rag_chunks: Json;
          run_id: string;
          started_at: string;
          status: string;
          thinking: string | null;
          tokens_in: number;
          tokens_out: number;
          tool_calls: Json;
          user_id: string;
        };
        Insert: {
          agent_id?: string | null;
          cost_usd?: number;
          created_at?: string;
          data_extractions?: Json;
          error_message?: string | null;
          finished_at?: string | null;
          id?: string;
          input?: Json;
          latency_ms?: number;
          llm_model?: string | null;
          llm_provider?: string | null;
          memory_used?: Json;
          node_id: string;
          node_kind?: string;
          node_label?: string | null;
          output?: string | null;
          parent_step_id?: string | null;
          rag_chunks?: Json;
          run_id: string;
          started_at?: string;
          status?: string;
          thinking?: string | null;
          tokens_in?: number;
          tokens_out?: number;
          tool_calls?: Json;
          user_id: string;
        };
        Update: {
          agent_id?: string | null;
          cost_usd?: number;
          created_at?: string;
          data_extractions?: Json;
          error_message?: string | null;
          finished_at?: string | null;
          id?: string;
          input?: Json;
          latency_ms?: number;
          llm_model?: string | null;
          llm_provider?: string | null;
          memory_used?: Json;
          node_id?: string;
          node_kind?: string;
          node_label?: string | null;
          output?: string | null;
          parent_step_id?: string | null;
          rag_chunks?: Json;
          run_id?: string;
          started_at?: string;
          status?: string;
          thinking?: string | null;
          tokens_in?: number;
          tokens_out?: number;
          tool_calls?: Json;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "swarm_run_steps_run_id_fkey";
            columns: ["run_id"];
            isOneToOne: false;
            referencedRelation: "swarm_runs";
            referencedColumns: ["id"];
          },
        ];
      };
      swarm_runs: {
        Row: {
          cancel_requested: boolean;
          created_at: string;
          error_count: number;
          error_message: string | null;
          final_output: string | null;
          finished_at: string | null;
          id: string;
          input_prompt: string | null;
          started_at: string;
          status: string;
          step_count: number;
          swarm_id: string | null;
          swarm_name: string | null;
          swarm_snapshot: Json;
          total_cost_usd: number;
          total_latency_ms: number;
          total_tokens_in: number;
          total_tokens_out: number;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          cancel_requested?: boolean;
          created_at?: string;
          error_count?: number;
          error_message?: string | null;
          final_output?: string | null;
          finished_at?: string | null;
          id?: string;
          input_prompt?: string | null;
          started_at?: string;
          status?: string;
          step_count?: number;
          swarm_id?: string | null;
          swarm_name?: string | null;
          swarm_snapshot?: Json;
          total_cost_usd?: number;
          total_latency_ms?: number;
          total_tokens_in?: number;
          total_tokens_out?: number;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          cancel_requested?: boolean;
          created_at?: string;
          error_count?: number;
          error_message?: string | null;
          final_output?: string | null;
          finished_at?: string | null;
          id?: string;
          input_prompt?: string | null;
          started_at?: string;
          status?: string;
          step_count?: number;
          swarm_id?: string | null;
          swarm_name?: string | null;
          swarm_snapshot?: Json;
          total_cost_usd?: number;
          total_latency_ms?: number;
          total_tokens_in?: number;
          total_tokens_out?: number;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      swarm_schedules: {
        Row: {
          created_at: string;
          id: string;
          input: string;
          input_state: Json;
          interval_minutes: number;
          is_active: boolean;
          last_run_at: string | null;
          last_run_error: string | null;
          last_run_status: string | null;
          name: string;
          reject_approvals: boolean;
          swarm_id: string;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          id?: string;
          input?: string;
          input_state?: Json;
          interval_minutes?: number;
          is_active?: boolean;
          last_run_at?: string | null;
          last_run_error?: string | null;
          last_run_status?: string | null;
          name?: string;
          reject_approvals?: boolean;
          swarm_id: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          id?: string;
          input?: string;
          input_state?: Json;
          interval_minutes?: number;
          is_active?: boolean;
          last_run_at?: string | null;
          last_run_error?: string | null;
          last_run_status?: string | null;
          name?: string;
          reject_approvals?: boolean;
          swarm_id?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "swarm_schedules_swarm_id_fkey";
            columns: ["swarm_id"];
            isOneToOne: false;
            referencedRelation: "swarms";
            referencedColumns: ["id"];
          },
        ];
      };
      swarm_versions: {
        Row: {
          created_at: string;
          edges: Json;
          id: string;
          kind: string;
          label: string;
          node_count: number;
          nodes: Json;
          swarm_id: string;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          edges?: Json;
          id?: string;
          kind?: string;
          label?: string;
          node_count?: number;
          nodes?: Json;
          swarm_id: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          edges?: Json;
          id?: string;
          kind?: string;
          label?: string;
          node_count?: number;
          nodes?: Json;
          swarm_id?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "swarm_versions_swarm_id_fkey";
            columns: ["swarm_id"];
            isOneToOne: false;
            referencedRelation: "swarms";
            referencedColumns: ["id"];
          },
        ];
      };
      swarms: {
        Row: {
          created_at: string;
          description: string | null;
          edges: Json;
          id: string;
          is_deployed: boolean;
          name: string;
          nodes: Json;
          published_at: string | null;
          published_by: string | null;
          published_edges: Json | null;
          published_nodes: Json | null;
          published_version_id: string | null;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          description?: string | null;
          edges?: Json;
          id?: string;
          is_deployed?: boolean;
          name?: string;
          nodes?: Json;
          published_at?: string | null;
          published_by?: string | null;
          published_edges?: Json | null;
          published_nodes?: Json | null;
          published_version_id?: string | null;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          description?: string | null;
          edges?: Json;
          id?: string;
          is_deployed?: boolean;
          name?: string;
          nodes?: Json;
          published_at?: string | null;
          published_by?: string | null;
          published_edges?: Json | null;
          published_nodes?: Json | null;
          published_version_id?: string | null;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      teams_bots: {
        Row: {
          app_id: string;
          app_password_enc: Json | null;
          created_at: string;
          display_name: string | null;
          id: string;
          is_active: boolean;
          last_activity_at: string | null;
          last_error: string | null;
          target_id: string | null;
          target_type: string | null;
          tenant_id: string | null;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          app_id: string;
          app_password_enc?: Json | null;
          created_at?: string;
          display_name?: string | null;
          id?: string;
          is_active?: boolean;
          last_activity_at?: string | null;
          last_error?: string | null;
          target_id?: string | null;
          target_type?: string | null;
          tenant_id?: string | null;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          app_id?: string;
          app_password_enc?: Json | null;
          created_at?: string;
          display_name?: string | null;
          id?: string;
          is_active?: boolean;
          last_activity_at?: string | null;
          last_error?: string | null;
          target_id?: string | null;
          target_type?: string | null;
          tenant_id?: string | null;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      user_data_rows: {
        Row: {
          id: number;
          row: Json;
          table_id: string;
        };
        Insert: {
          id?: number;
          row: Json;
          table_id: string;
        };
        Update: {
          id?: number;
          row?: Json;
          table_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "user_data_rows_table_id_fkey";
            columns: ["table_id"];
            isOneToOne: false;
            referencedRelation: "user_data_tables";
            referencedColumns: ["id"];
          },
        ];
      };
      user_data_semantics: {
        Row: {
          business_name: string | null;
          column_meta: Json;
          created_at: string;
          id: string;
          is_sample: boolean;
          join_hints: Json;
          primary_key: string | null;
          table_description: string | null;
          table_id: string;
          updated_at: string;
          user_id: string | null;
        };
        Insert: {
          business_name?: string | null;
          column_meta?: Json;
          created_at?: string;
          id?: string;
          is_sample?: boolean;
          join_hints?: Json;
          primary_key?: string | null;
          table_description?: string | null;
          table_id: string;
          updated_at?: string;
          user_id?: string | null;
        };
        Update: {
          business_name?: string | null;
          column_meta?: Json;
          created_at?: string;
          id?: string;
          is_sample?: boolean;
          join_hints?: Json;
          primary_key?: string | null;
          table_description?: string | null;
          table_id?: string;
          updated_at?: string;
          user_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "user_data_semantics_table_id_fkey";
            columns: ["table_id"];
            isOneToOne: false;
            referencedRelation: "user_data_tables";
            referencedColumns: ["id"];
          },
        ];
      };
      user_data_table_versions: {
        Row: {
          columns: Json;
          created_at: string;
          id: string;
          note: string | null;
          reason: string;
          row_count: number;
          rows: Json | null;
          rows_omitted: boolean;
          table_id: string;
          user_id: string;
        };
        Insert: {
          columns?: Json;
          created_at?: string;
          id?: string;
          note?: string | null;
          reason?: string;
          row_count?: number;
          rows?: Json | null;
          rows_omitted?: boolean;
          table_id: string;
          user_id: string;
        };
        Update: {
          columns?: Json;
          created_at?: string;
          id?: string;
          note?: string | null;
          reason?: string;
          row_count?: number;
          rows?: Json | null;
          rows_omitted?: boolean;
          table_id?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "user_data_table_versions_table_id_fkey";
            columns: ["table_id"];
            isOneToOne: false;
            referencedRelation: "user_data_tables";
            referencedColumns: ["id"];
          },
        ];
      };
      user_data_tables: {
        Row: {
          columns: Json;
          created_at: string;
          data_loaded_at: string | null;
          id: string;
          is_sample: boolean;
          name: string;
          parquet_bytes: number | null;
          parquet_last_used_at: string | null;
          parquet_rows: number | null;
          parquet_synced_at: string | null;
          saas_connection_id: string | null;
          saas_stream: string | null;
          source_filename: string | null;
          storage_mode: string;
          updated_at: string;
          user_id: string | null;
        };
        Insert: {
          columns?: Json;
          created_at?: string;
          data_loaded_at?: string | null;
          id?: string;
          is_sample?: boolean;
          name: string;
          parquet_bytes?: number | null;
          parquet_last_used_at?: string | null;
          parquet_rows?: number | null;
          parquet_synced_at?: string | null;
          saas_connection_id?: string | null;
          saas_stream?: string | null;
          source_filename?: string | null;
          storage_mode?: string;
          updated_at?: string;
          user_id?: string | null;
        };
        Update: {
          columns?: Json;
          created_at?: string;
          data_loaded_at?: string | null;
          id?: string;
          is_sample?: boolean;
          name?: string;
          parquet_bytes?: number | null;
          parquet_last_used_at?: string | null;
          parquet_rows?: number | null;
          parquet_synced_at?: string | null;
          saas_connection_id?: string | null;
          saas_stream?: string | null;
          source_filename?: string | null;
          storage_mode?: string;
          updated_at?: string;
          user_id?: string | null;
        };
        Relationships: [
          {
            foreignKeyName: "user_data_tables_saas_connection_id_fkey";
            columns: ["saas_connection_id"];
            isOneToOne: false;
            referencedRelation: "saas_connections";
            referencedColumns: ["id"];
          },
        ];
      };
      user_keys: {
        Row: {
          created_at: string;
          customer_key_id: string | null;
          erased_at: string | null;
          erased_by: string | null;
          id: string;
          iv: string | null;
          kid: string;
          material: string | null;
          user_id: string;
          wrapped_by: string;
        };
        Insert: {
          created_at?: string;
          customer_key_id?: string | null;
          erased_at?: string | null;
          erased_by?: string | null;
          id?: string;
          iv?: string | null;
          kid: string;
          material?: string | null;
          user_id: string;
          wrapped_by: string;
        };
        Update: {
          created_at?: string;
          customer_key_id?: string | null;
          erased_at?: string | null;
          erased_by?: string | null;
          id?: string;
          iv?: string | null;
          kid?: string;
          material?: string | null;
          user_id?: string;
          wrapped_by?: string;
        };
        Relationships: [
          {
            foreignKeyName: "user_keys_customer_key_id_fkey";
            columns: ["customer_key_id"];
            isOneToOne: false;
            referencedRelation: "customer_keys";
            referencedColumns: ["id"];
          },
        ];
      };
      user_prep_flows: {
        Row: {
          config: Json;
          created_at: string;
          id: string;
          last_refresh_at: string | null;
          last_refresh_error: string | null;
          last_run_at: string | null;
          name: string;
          output_table_id: string | null;
          output_table_name: string | null;
          refresh_enabled: boolean;
          refresh_interval_minutes: number | null;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          config?: Json;
          created_at?: string;
          id?: string;
          last_refresh_at?: string | null;
          last_refresh_error?: string | null;
          last_run_at?: string | null;
          name: string;
          output_table_id?: string | null;
          output_table_name?: string | null;
          refresh_enabled?: boolean;
          refresh_interval_minutes?: number | null;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          config?: Json;
          created_at?: string;
          id?: string;
          last_refresh_at?: string | null;
          last_refresh_error?: string | null;
          last_run_at?: string | null;
          name?: string;
          output_table_id?: string | null;
          output_table_name?: string | null;
          refresh_enabled?: boolean;
          refresh_interval_minutes?: number | null;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      user_prompts: {
        Row: {
          category: string;
          content: string;
          created_at: string;
          description: string | null;
          id: string;
          tags: string[];
          title: string;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          category?: string;
          content: string;
          created_at?: string;
          description?: string | null;
          id?: string;
          tags?: string[];
          title: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          category?: string;
          content?: string;
          created_at?: string;
          description?: string | null;
          id?: string;
          tags?: string[];
          title?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      user_python_notebooks: {
        Row: {
          cells: Json;
          created_at: string;
          description: string | null;
          id: string;
          title: string;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          cells?: Json;
          created_at?: string;
          description?: string | null;
          id?: string;
          title?: string;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          cells?: Json;
          created_at?: string;
          description?: string | null;
          id?: string;
          title?: string;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      user_roles: {
        Row: {
          created_at: string;
          created_by: string | null;
          id: string;
          role: string;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          created_by?: string | null;
          id?: string;
          role: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          created_by?: string | null;
          id?: string;
          role?: string;
          user_id?: string;
        };
        Relationships: [];
      };
      user_saved_metrics: {
        Row: {
          created_at: string;
          description: string | null;
          example_question: string | null;
          id: string;
          name: string;
          sql_expression: string;
          table_id: string | null;
          updated_at: string;
          user_id: string;
        };
        Insert: {
          created_at?: string;
          description?: string | null;
          example_question?: string | null;
          id?: string;
          name: string;
          sql_expression: string;
          table_id?: string | null;
          updated_at?: string;
          user_id: string;
        };
        Update: {
          created_at?: string;
          description?: string | null;
          example_question?: string | null;
          id?: string;
          name?: string;
          sql_expression?: string;
          table_id?: string | null;
          updated_at?: string;
          user_id?: string;
        };
        Relationships: [
          {
            foreignKeyName: "user_saved_metrics_table_id_fkey";
            columns: ["table_id"];
            isOneToOne: false;
            referencedRelation: "user_data_tables";
            referencedColumns: ["id"];
          },
        ];
      };
      user_secrets: {
        Row: {
          allowed_hosts: string[];
          created_at: string;
          description: string | null;
          id: string;
          name: string;
          updated_at: string;
          user_id: string;
          value: Json;
        };
        Insert: {
          allowed_hosts?: string[];
          created_at?: string;
          description?: string | null;
          id?: string;
          name: string;
          updated_at?: string;
          user_id: string;
          value?: Json;
        };
        Update: {
          allowed_hosts?: string[];
          created_at?: string;
          description?: string | null;
          id?: string;
          name?: string;
          updated_at?: string;
          user_id?: string;
          value?: Json;
        };
        Relationships: [];
      };
    };
    Views: {
      [_ in never]: never;
    };
    Functions: {
      account_recover: {
        Args: { p_user: string };
        Returns: Json;
      };
      account_soft_delete: {
        Args: { p_actor: string | null; p_actor_email: string | null; p_user: string };
        Returns: Json;
      };
      admin_spend_by_user: {
        Args: { _since: string };
        Returns: {
          calls: number;
          cost: number;
          tokens: number;
          user_id: string;
        }[];
      };
      audit_chain_verify: {
        Args: never;
        Returns: {
          checked: number;
          earlier_gaps: number;
          first_broken_seq: number;
          retention_gaps: number;
        }[];
      };
      audit_purge_events: {
        Args: { _ids: string[]; _reason?: Json };
        Returns: number;
      };
      bi_touch_view: { Args: { _dashboard_id: string }; Returns: undefined };
      budget_spend_since: {
        Args: {
          _scope_id?: string;
          _scope_type?: string;
          _since: string;
          _user_id: string;
          _user_ids?: string[];
        };
        Returns: number;
      };
      can_access_workspace: {
        Args: { uid: string; wid: string };
        Returns: boolean;
      };
      can_use_notebook_runtime: { Args: { uid: string }; Returns: boolean };
      cleanup_old_observability_data: { Args: never; Returns: undefined };
      concurrency_acquire: {
        Args: { _bucket: string; _lease_seconds?: number; _max: number };
        Returns: string;
      };
      concurrency_release: { Args: { _id: string }; Returns: undefined };
      deleted_account_notice: {
        Args: { p_email: string };
        Returns: Json;
      };
      deleted_account_notice_window: {
        Args: never;
        Returns: number;
      };
      ml_experiment_run_write: {
        Args: {
          p_run_id: string;
          p_user_id: string;
          p_params: Json;
          p_metrics: Json;
          p_max_keys: number;
          p_close?: Json;
        };
        Returns: Json;
      };
      accessible_lakehouse_schemas: {
        Args: { uid: string };
        Returns: Database["public"]["Tables"]["lakehouse_schemas"]["Row"][];
      };
      destroy_customer_key: { Args: { p_by: string; p_id: string }; Returns: number };
      has_resource_access: {
        Args: { rid: string; rtype: string; uid: string };
        Returns: boolean;
      };
      has_unrestricted_resource_access: {
        Args: { rid: string; rtype: string; uid: string };
        Returns: boolean;
      };
      increment_blog_view: { Args: { _slug: string }; Returns: number };
      increment_gateway_cache_hit: {
        Args: { p_id: string };
        Returns: undefined;
      };
      increment_ml_deployment_use: {
        Args: { p_id: string };
        Returns: undefined;
      };
      insert_sample_rows: {
        Args: { _rows: Json; _table_id: string };
        Returns: number;
      };
      is_superadmin: { Args: { uid: string }; Returns: boolean };
      is_swarm_approver: {
        Args: { p_group_ids: string[]; p_user_ids: string[]; uid: string };
        Returns: boolean;
      };
      kb_claim_index_jobs: {
        Args: {
          p_claim: string;
          p_documents?: string[];
          p_lease_seconds: number;
          p_limit: number;
        };
        Returns: Database["public"]["Tables"]["kb_index_jobs"]["Row"][];
      };
      kb_keyword_passages: {
        Args: { kb_ids: string[]; match_count?: number; query_text: string };
        Returns: {
          chunk_index: number;
          chunk_kind: string;
          content: string;
          document_id: string;
          every_word: boolean;
          id: string;
          knowledge_base_id: string;
          parent_content: string;
          parent_id: string;
          question: string;
          rank: number;
        }[];
      };
      keyword_kb_chunks: {
        Args: { kb_ids: string[]; match_count?: number; query_text: string };
        Returns: {
          chunk_index: number;
          chunk_kind: string;
          content: string;
          document_id: string;
          id: string;
          knowledge_base_id: string;
          parent_content: string;
          parent_id: string;
          question: string;
          rank: number;
        }[];
      };
      match_gateway_cache: {
        Args: {
          min_similarity?: number;
          p_prompt_hash: string;
          p_target_key: string;
          p_user_id: string;
          query_embedding: string;
        };
        Returns: {
          answer: string;
          id: string;
          model: string;
          question: string;
          similarity: number;
        }[];
      };
      match_kb_chunks: {
        Args: {
          kb_ids: string[];
          match_count?: number;
          query_embedding: string;
        };
        Returns: {
          chunk_index: number;
          content: string;
          document_id: string;
          id: string;
          knowledge_base_id: string;
          similarity: number;
        }[];
      };
      match_kb_chunks_v2: {
        Args: {
          kb_ids: string[];
          match_count?: number;
          query_embedding: string;
        };
        Returns: {
          chunk_index: number;
          chunk_kind: string;
          content: string;
          document_id: string;
          id: string;
          knowledge_base_id: string;
          parent_content: string;
          parent_id: string;
          question: string;
          similarity: number;
        }[];
      };
      ml_job_advance_phase: {
        Args: {
          _algorithm: string | null;
          _from: string;
          _job: string;
          _parts: Json | null;
          _search: Json | null;
          _shards: number;
          _to: string;
        };
        Returns: { claimed: boolean }[];
      };
      ml_job_record_shard: {
        Args: { _job: string; _phase: string; _result: Json; _shard: number };
        Returns: {
          done: number;
          total: number;
        }[];
      };
      prune_agent_memory_items: {
        Args: { _agent_id: string; _max: number; _user_id: string };
        Returns: number;
      };
      purge_deleted_accounts: {
        Args: never;
        Returns: number;
      };
      rate_limit_sweep: { Args: never; Returns: undefined };
      record_ml_canary_result: {
        Args: { p_error: string | null; p_failed: boolean; p_id: string; p_side: string };
        Returns: undefined;
      };
      record_ml_shadow_result: {
        Args: { p_agreed: number; p_error: string | null; p_id: string; p_rows: number };
        Returns: undefined;
      };
      rate_limit_take: {
        Args: { _bucket: string; _max: number; _window_seconds?: number };
        Returns: boolean;
      };
      // 20270109000000: give accounts on a provider's domains its identity. Service role only.
      sso_link_accounts: { Args: { p_provider: string }; Returns: number };
      // 20270110000000: an account is opened by single sign-on only when its
      // address was proven, or an admin says it is theirs. Service role only.
      sso_vouch_accounts: { Args: { p_users: string[] }; Returns: number };
      sso_unlinked_accounts: {
        Args: { p_provider: string; p_limit?: number };
        Returns: {
          id: string;
          email: string;
          created_at: string | null;
          last_sign_in_at: string | null;
          total: number;
        }[];
      };
      // 20270109020000: SCIM's user lookups, a page at a time. Service role only.
      scim_users_page: {
        Args: {
          p_attribute: string | null;
          p_value: string | null;
          p_offset?: number;
          p_limit?: number;
        };
        Returns: {
          id: string;
          email: string | null;
          created_at: string;
          updated_at: string;
          banned_until: string | null;
          app_metadata: Json;
          user_metadata: Json;
          total: number;
        }[];
      };
      merge_dataset_rows: {
        Args: { p_key: string; p_staging: string; p_target: string };
        Returns: { updated: number; inserted: number }[];
      };
      redeem_notebook_bootstrap: {
        Args: { p_session: string; p_hash: string; p_window_minutes?: number };
        Returns: Json;
      };
      // 20261118000000 (R509): which addresses are accounts here. Service role only.
      report_recipient_accounts: { Args: { _emails: string[] }; Returns: string[] };
      seed_bi_sample_dashboards: { Args: { _uid: string }; Returns: undefined };
      seed_bi_sample_extras: { Args: { _uid: string }; Returns: undefined };
      shared_dataset_rows: { Args: { _table_id: string }; Returns: Json[] };
      // 20261115000000 (R491): a dataset's columns as the caller may see them,
      // and every dataset shared with the caller, its columns through the mask.
      shared_dataset_columns: { Args: { _table_id: string }; Returns: Json };
      shared_datasets: {
        Args: never;
        Returns: {
          id: string;
          name: string;
          user_id: string | null;
          is_sample: boolean;
          source_filename: string | null;
          columns: Json;
          created_at: string;
          updated_at: string;
          data_loaded_at: string | null;
          parquet_rows: number | null;
          parquet_bytes: number | null;
          rows_sealed: boolean;
        }[];
      };
      start_lakehouse_statement: {
        Args: {
          p_id: string;
          p_kind: string;
          p_limit_seconds: number;
          p_lost_after_seconds: number;
          p_max_running: number;
          p_sql: string;
          p_user_id: string;
          p_worker: string;
        };
        Returns: number;
      };
      upsert_sample_dataset: {
        Args: { _columns: Json; _name: string; _source_filename: string };
        Returns: string;
      };
      // 20261123000000 (R519): who can read a dataset, for its owner only.
      dataset_access: {
        Args: { p_dataset_id: string };
        Returns: {
          grant_id: string;
          principal_type: string;
          principal_id: string;
          name: string | null;
          email: string | null;
          member_count: number | null;
          row_filter: Json | null;
          column_mask: string[];
          granted_at: string;
          granted_by_name: string | null;
        }[];
      };
      // 20261122000000 (R516): the trash.
      trash_object: {
        Args: { p_kind: string; p_id: string };
        Returns: string;
      };
      restore_trash: {
        Args: { p_trash_id: string };
        Returns: Json;
      };
      my_trash: {
        Args: never;
        Returns: {
          id: string;
          kind: string;
          object_id: string;
          name: string;
          deleted_at: string;
          purge_after: string;
          row_count: number;
        }[];
      };
      empty_trash: {
        Args: { p_trash_id?: string | null };
        Returns: number;
      };
      // 20261127000000 (R531): the caller's queries since a time, by source and engine.
      // 20261231000000: seat licensing. Service role only.
      license_counts: {
        Args: never;
        Returns: { root_user_id: string | null; other_users: number; seats_used: number }[];
      };
      license_seat_holders: {
        Args: never;
        Returns: { user_id: string; email: string; display_name: string | null; since: string }[];
      };
      license_admit: {
        Args: { p_user: string };
        Returns: string | null;
      };
      license_pin_root: {
        Args: { p_email: string };
        Returns: string | null;
      };
      query_history_retention_days: {
        Args: never;
        Returns: number;
      };
      query_log_summary: {
        Args: { p_since: string };
        Returns: {
          via: string;
          engine: string;
          queries: number;
          failed: number;
          bytes_scanned: number;
          cost_usd: number;
          ai_cost_usd: number;
          duration_ms: number;
        }[];
      };
      // 20261231020000: one dashboard's queries over a window, by widget.
      query_log_by_source: {
        Args: { p_source: string; p_since: string };
        Returns: {
          item: string | null;
          queries: number;
          failed: number;
          typical_ms: number | null;
          slowest_ms: number | null;
          bytes_scanned: number;
          cost_usd: number;
          latest_id: string;
          latest_at: string;
        }[];
      };
      purge_expired_etl_quarantine: {
        Args: never;
        Returns: number;
      };
      schema_registry_add_version: {
        Args: {
          p_schema_id: string;
          p_expected_latest: number;
          p_definition: string;
          p_refs: Json;
          p_fingerprint: string;
          p_metadata: Json;
          p_created_by: string | null;
          p_created_via: string;
        };
        Returns: Database["public"]["Tables"]["schema_registry_versions"]["Row"];
      };
      schema_registry_record_failure: {
        Args: {
          p_schema_id: string;
          p_definition: string;
          p_refs: Json;
          p_fingerprint: string;
          p_reason: string;
          p_created_by: string | null;
          p_created_via: string;
        };
        Returns: undefined;
      };
      purge_expired_trash: {
        Args: never;
        Returns: number;
      };
      // 20261116000000 (R492): the caller's applicable grants, with whether
      // each masks anything and never the mask's terms.
      my_resource_grants: {
        Args: { _resource_type?: string; _resource_ids?: string[] };
        Returns: {
          id: string;
          resource_type: string;
          resource_id: string;
          principal_type: string;
          principal_id: string;
          row_filter: Json | null;
          masked: boolean;
          created_by: string | null;
          created_at: string;
        }[];
      };
    };
    Enums: {
      [_ in never]: never;
    };
    CompositeTypes: {
      [_ in never]: never;
    };
  };
};

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">;

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">];

export type Tables<
  DefaultSchemaTableNameOrOptions extends
    | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
        DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R;
    }
    ? R
    : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
    ? (DefaultSchema["Tables"] & DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
        Row: infer R;
      }
      ? R
      : never
    : never;

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema["Tables"] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Insert: infer I;
    }
    ? I
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Insert: infer I;
      }
      ? I
      : never
    : never;

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
    keyof DefaultSchema["Tables"] | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
      Update: infer U;
    }
    ? U
    : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
    ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
        Update: infer U;
      }
      ? U
      : never
    : never;

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
    keyof DefaultSchema["Enums"] | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
    ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
    : never;

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
    keyof DefaultSchema["CompositeTypes"] | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals;
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals;
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
    ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
    : never;

export const Constants = {
  graphql_public: {
    Enums: {},
  },
  public: {
    Enums: {},
  },
} as const;
