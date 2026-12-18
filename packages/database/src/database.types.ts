export type Json =
  | string
  | number
  | boolean
  | null
  | { [key: string]: Json | undefined }
  | Json[]

export type Database = {
  // Allows to automatically instantiate createClient with right options
  // instead of createClient<Database, { PostgrestVersion: 'XX' }>(URL, KEY)
  __InternalSupabase: {
    PostgrestVersion: "14.5"
  }
  public: {
    Tables: {
      addresses: {
        Row: {
          address_line: string
          contact_id: string
          created_at: string
          district: string | null
          formatted_address: string | null
          geocoded_at: string | null
          id: string
          is_default: boolean
          latitude: number | null
          location_source: string | null
          longitude: number | null
          phone: string
          place_id: string | null
          province: string | null
          recipient_name: string
          updated_at: string
          ward: string | null
        }
        Insert: {
          address_line: string
          contact_id: string
          created_at?: string
          district?: string | null
          formatted_address?: string | null
          geocoded_at?: string | null
          id?: string
          is_default?: boolean
          latitude?: number | null
          location_source?: string | null
          longitude?: number | null
          phone: string
          place_id?: string | null
          province?: string | null
          recipient_name: string
          updated_at?: string
          ward?: string | null
        }
        Update: {
          address_line?: string
          contact_id?: string
          created_at?: string
          district?: string | null
          formatted_address?: string | null
          geocoded_at?: string | null
          id?: string
          is_default?: boolean
          latitude?: number | null
          location_source?: string | null
          longitude?: number | null
          phone?: string
          place_id?: string | null
          province?: string | null
          recipient_name?: string
          updated_at?: string
          ward?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "addresses_contact_id_fkey"
            columns: ["contact_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["id"]
          },
        ]
      }
      alerts: {
        Row: {
          alert_type: string
          created_at: string
          details: Json | null
          detected_at: string
          id: string
          last_notified_at: string | null
          message: string
          order_id: string | null
          resolved_at: string | null
          resolved_by: string | null
          status: string
          title: string
        }
        Insert: {
          alert_type: string
          created_at?: string
          details?: Json | null
          detected_at?: string
          id?: string
          last_notified_at?: string | null
          message: string
          order_id?: string | null
          resolved_at?: string | null
          resolved_by?: string | null
          status?: string
          title: string
        }
        Update: {
          alert_type?: string
          created_at?: string
          details?: Json | null
          detected_at?: string
          id?: string
          last_notified_at?: string | null
          message?: string
          order_id?: string | null
          resolved_at?: string | null
          resolved_by?: string | null
          status?: string
          title?: string
        }
        Relationships: [
          {
            foreignKeyName: "alerts_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "alerts_resolved_by_fkey"
            columns: ["resolved_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      audit_logs: {
        Row: {
          action: string
          created_at: string
          entity_id: string
          entity_type: string
          id: string
          ip_address: string | null
          new_data: Json | null
          old_data: Json | null
          user_id: string | null
        }
        Insert: {
          action: string
          created_at?: string
          entity_id: string
          entity_type: string
          id?: string
          ip_address?: string | null
          new_data?: Json | null
          old_data?: Json | null
          user_id?: string | null
        }
        Update: {
          action?: string
          created_at?: string
          entity_id?: string
          entity_type?: string
          id?: string
          ip_address?: string | null
          new_data?: Json | null
          old_data?: Json | null
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "audit_logs_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      blockchain_events: {
        Row: {
          block_number: number | null
          chain_timestamp: string | null
          created_at: string
          delivery_event_id: string | null
          event_data_hash: string | null
          event_payload: Json | null
          event_type: string
          id: string
          late_anchor: boolean
          order_id: string
          performed_by: string | null
          previous_hash: string | null
          transaction_hash: string | null
          tx_status: string
        }
        Insert: {
          block_number?: number | null
          chain_timestamp?: string | null
          created_at?: string
          delivery_event_id?: string | null
          event_data_hash?: string | null
          event_payload?: Json | null
          event_type: string
          id?: string
          late_anchor?: boolean
          order_id: string
          performed_by?: string | null
          previous_hash?: string | null
          transaction_hash?: string | null
          tx_status?: string
        }
        Update: {
          block_number?: number | null
          chain_timestamp?: string | null
          created_at?: string
          delivery_event_id?: string | null
          event_data_hash?: string | null
          event_payload?: Json | null
          event_type?: string
          id?: string
          late_anchor?: boolean
          order_id?: string
          performed_by?: string | null
          previous_hash?: string | null
          transaction_hash?: string | null
          tx_status?: string
        }
        Relationships: [
          {
            foreignKeyName: "blockchain_events_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "blockchain_events_delivery_event_id_fkey"
            columns: ["delivery_event_id"]
            isOneToOne: false
            referencedRelation: "delivery_events"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "blockchain_events_performed_by_fkey"
            columns: ["performed_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      blockchain_event_integrity_issues: {
        Row: {
          computed_event_data_hash: string | null
          event_id: string
          last_detected_at: string
          reason: string
          stored_event_data_hash: string | null
        }
        Insert: {
          computed_event_data_hash?: string | null
          event_id: string
          last_detected_at?: string
          reason: string
          stored_event_data_hash?: string | null
        }
        Update: {
          computed_event_data_hash?: string | null
          event_id?: string
          last_detected_at?: string
          reason?: string
          stored_event_data_hash?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "blockchain_event_integrity_issues_event_id_fkey"
            columns: ["event_id"]
            isOneToOne: true
            referencedRelation: "blockchain_events"
            referencedColumns: ["id"]
          },
        ]
      }
      blockchain_worker_cursors: {
        Row: {
          cursor_created_at: string | null
          cursor_event_id: string | null
          updated_at: string
          worker_name: string
        }
        Insert: {
          cursor_created_at?: string | null
          cursor_event_id?: string | null
          updated_at?: string
          worker_name: string
        }
        Update: {
          cursor_created_at?: string | null
          cursor_event_id?: string | null
          updated_at?: string
          worker_name?: string
        }
        Relationships: []
      }
      cash_handover_items: {
        Row: {
          amount: number
          handover_id: string
          id: string
          kind: string
          order_id: string
        }
        Insert: {
          amount: number
          handover_id: string
          id?: string
          kind: string
          order_id: string
        }
        Update: {
          amount?: number
          handover_id?: string
          id?: string
          kind?: string
          order_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "cash_handover_items_handover_id_fkey"
            columns: ["handover_id"]
            isOneToOne: false
            referencedRelation: "cash_handovers"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "cash_handover_items_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
      }
      cash_handovers: {
        Row: {
          cod_amount: number
          confirmed_at: string | null
          confirmed_by: string | null
          created_at: string
          fee_amount: number
          id: string
          note: string | null
          received_amount: number | null
          shipper_id: string
          status: string
          submitted_at: string
          warehouse_id: string
        }
        Insert: {
          cod_amount?: number
          confirmed_at?: string | null
          confirmed_by?: string | null
          created_at?: string
          fee_amount?: number
          id?: string
          note?: string | null
          received_amount?: number | null
          shipper_id: string
          status?: string
          submitted_at?: string
          warehouse_id: string
        }
        Update: {
          cod_amount?: number
          confirmed_at?: string | null
          confirmed_by?: string | null
          created_at?: string
          fee_amount?: number
          id?: string
          note?: string | null
          received_amount?: number | null
          shipper_id?: string
          status?: string
          submitted_at?: string
          warehouse_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "cash_handovers_shipper_id_fkey"
            columns: ["shipper_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "cash_handovers_warehouse_id_fkey"
            columns: ["warehouse_id"]
            isOneToOne: false
            referencedRelation: "warehouses"
            referencedColumns: ["id"]
          },
        ]
      }
      cod_transactions: {
        Row: {
          amount: number
          collected_at: string | null
          collected_by: string | null
          handed_over_at: string | null
          handover_id: string | null
          id: string
          note: string | null
          order_id: string
          reconciled_at: string | null
          reconciled_by: string | null
          remit_account: string | null
          remit_amount: number | null
          remit_fee: number
          remit_method: string | null
          remit_note: string | null
          remit_reference: string | null
          remitted_at: string | null
          remitted_by: string | null
          status: Database["public"]["Enums"]["cod_transaction_status"]
        }
        Insert: {
          amount: number
          collected_at?: string | null
          collected_by?: string | null
          handed_over_at?: string | null
          handover_id?: string | null
          id?: string
          note?: string | null
          order_id: string
          reconciled_at?: string | null
          reconciled_by?: string | null
          remit_account?: string | null
          remit_amount?: number | null
          remit_fee?: number
          remit_method?: string | null
          remit_note?: string | null
          remit_reference?: string | null
          remitted_at?: string | null
          remitted_by?: string | null
          status?: Database["public"]["Enums"]["cod_transaction_status"]
        }
        Update: {
          amount?: number
          collected_at?: string | null
          collected_by?: string | null
          handed_over_at?: string | null
          handover_id?: string | null
          id?: string
          note?: string | null
          order_id?: string
          reconciled_at?: string | null
          reconciled_by?: string | null
          remit_account?: string | null
          remit_amount?: number | null
          remit_fee?: number
          remit_method?: string | null
          remit_note?: string | null
          remit_reference?: string | null
          remitted_at?: string | null
          remitted_by?: string | null
          status?: Database["public"]["Enums"]["cod_transaction_status"]
        }
        Relationships: [
          {
            foreignKeyName: "cod_transactions_collected_by_fkey"
            columns: ["collected_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "cod_transactions_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "cod_transactions_reconciled_by_fkey"
            columns: ["reconciled_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      contacts: {
        Row: {
          created_at: string
          default_address_id: string | null
          email: string | null
          id: string
          name: string
          phone: string
          type: Database["public"]["Enums"]["contact_type"]
          updated_at: string
          user_id: string | null
        }
        Insert: {
          created_at?: string
          default_address_id?: string | null
          email?: string | null
          id?: string
          name: string
          phone: string
          type: Database["public"]["Enums"]["contact_type"]
          updated_at?: string
          user_id?: string | null
        }
        Update: {
          created_at?: string
          default_address_id?: string | null
          email?: string | null
          id?: string
          name?: string
          phone?: string
          type?: Database["public"]["Enums"]["contact_type"]
          updated_at?: string
          user_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "contacts_default_address_id_fkey"
            columns: ["default_address_id"]
            isOneToOne: false
            referencedRelation: "addresses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "contacts_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      courier_locations: {
        Row: {
          accuracy_m: number | null
          courier_id: string
          created_at: string
          heading_deg: number | null
          id: string
          latitude: number
          longitude: number
          order_id: string
          recorded_at: string
          shipment_leg_id: string
          speed_mps: number | null
        }
        Insert: {
          accuracy_m?: number | null
          courier_id: string
          created_at?: string
          heading_deg?: number | null
          id?: string
          latitude: number
          longitude: number
          order_id: string
          recorded_at?: string
          shipment_leg_id: string
          speed_mps?: number | null
        }
        Update: {
          accuracy_m?: number | null
          courier_id?: string
          created_at?: string
          heading_deg?: number | null
          id?: string
          latitude?: number
          longitude?: number
          order_id?: string
          recorded_at?: string
          shipment_leg_id?: string
          speed_mps?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "courier_locations_courier_id_fkey"
            columns: ["courier_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "courier_locations_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "courier_locations_shipment_leg_id_fkey"
            columns: ["shipment_leg_id"]
            isOneToOne: false
            referencedRelation: "shipment_legs"
            referencedColumns: ["id"]
          },
        ]
      }
      deliveries: {
        Row: {
          assigned_at: string
          assigned_by: string
          delivery_staff_id: string
          id: string
          is_return: boolean
          order_id: string
          received_at: string | null
          shipment_leg_id: string | null
        }
        Insert: {
          assigned_at?: string
          assigned_by: string
          delivery_staff_id: string
          id?: string
          is_return?: boolean
          order_id: string
          received_at?: string | null
          shipment_leg_id?: string | null
        }
        Update: {
          assigned_at?: string
          assigned_by?: string
          delivery_staff_id?: string
          id?: string
          is_return?: boolean
          order_id?: string
          received_at?: string | null
          shipment_leg_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "deliveries_assigned_by_fkey"
            columns: ["assigned_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "deliveries_delivery_staff_id_fkey"
            columns: ["delivery_staff_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "deliveries_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "deliveries_shipment_leg_id_fkey"
            columns: ["shipment_leg_id"]
            isOneToOne: false
            referencedRelation: "shipment_legs"
            referencedColumns: ["id"]
          },
        ]
      }
      delivery_attempts: {
        Row: {
          attempt_no: number
          attempt_time: string
          delivery_id: string
          id: string
          note: string | null
          reason_fail: string | null
          result: Database["public"]["Enums"]["delivery_attempt_result"]
        }
        Insert: {
          attempt_no?: number
          attempt_time?: string
          delivery_id: string
          id?: string
          note?: string | null
          reason_fail?: string | null
          result: Database["public"]["Enums"]["delivery_attempt_result"]
        }
        Update: {
          attempt_no?: number
          attempt_time?: string
          delivery_id?: string
          id?: string
          note?: string | null
          reason_fail?: string | null
          result?: Database["public"]["Enums"]["delivery_attempt_result"]
        }
        Relationships: [
          {
            foreignKeyName: "delivery_attempts_delivery_id_fkey"
            columns: ["delivery_id"]
            isOneToOne: false
            referencedRelation: "deliveries"
            referencedColumns: ["id"]
          },
        ]
      }
      delivery_events: {
        Row: {
          delivery_id: string
          event_time: string
          from_status_id: string | null
          id: string
          idempotency_key: string | null
          image_url: string | null
          idempotency_result: Json | null
          leg_attempt_no: number | null
          location_lat: number | null
          location_lng: number | null
          note: string | null
          order_id: string
          performed_by: string
          request_hash: string | null
          status_id: string
        }
        Insert: {
          delivery_id: string
          event_time?: string
          from_status_id?: string | null
          id?: string
          idempotency_key?: string | null
          image_url?: string | null
          idempotency_result?: Json | null
          leg_attempt_no?: number | null
          location_lat?: number | null
          location_lng?: number | null
          note?: string | null
          order_id: string
          performed_by: string
          request_hash?: string | null
          status_id: string
        }
        Update: {
          delivery_id?: string
          event_time?: string
          from_status_id?: string | null
          id?: string
          idempotency_key?: string | null
          image_url?: string | null
          idempotency_result?: Json | null
          leg_attempt_no?: number | null
          location_lat?: number | null
          location_lng?: number | null
          note?: string | null
          order_id?: string
          performed_by?: string
          request_hash?: string | null
          status_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "delivery_events_delivery_id_fkey"
            columns: ["delivery_id"]
            isOneToOne: false
            referencedRelation: "deliveries"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "delivery_events_from_status_id_fkey"
            columns: ["from_status_id"]
            isOneToOne: false
            referencedRelation: "order_statuses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "delivery_events_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "delivery_events_performed_by_fkey"
            columns: ["performed_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "delivery_events_status_id_fkey"
            columns: ["status_id"]
            isOneToOne: false
            referencedRelation: "order_statuses"
            referencedColumns: ["id"]
          },
        ]
      }
      guest_orders: {
        Row: {
          created_at: string
          order_id: string
          sender_email: string
          sender_phone: string
          verified_auth_user_id: string
        }
        Insert: {
          created_at?: string
          order_id: string
          sender_email: string
          sender_phone: string
          verified_auth_user_id: string
        }
        Update: {
          created_at?: string
          order_id?: string
          sender_email?: string
          sender_phone?: string
          verified_auth_user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "guest_orders_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: true
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
      }
      notifications: {
        Row: {
          created_at: string
          id: string
          is_read: boolean
          message: string
          order_id: string | null
          read_at: string | null
          title: string
          type: string
          user_id: string
        }
        Insert: {
          created_at?: string
          id?: string
          is_read?: boolean
          message: string
          order_id?: string | null
          read_at?: string | null
          title: string
          type: string
          user_id: string
        }
        Update: {
          created_at?: string
          id?: string
          is_read?: boolean
          message?: string
          order_id?: string | null
          read_at?: string | null
          title?: string
          type?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "notifications_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "notifications_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      order_feedback: {
        Row: {
          author_role: string | null
          category: string | null
          created_at: string
          id: string
          kind: string
          message: string
          order_id: string
          rating: number | null
          verified_auth_user_id: string
        }
        Insert: {
          author_role?: string | null
          category?: string | null
          created_at?: string
          id?: string
          kind: string
          message: string
          order_id: string
          rating?: number | null
          verified_auth_user_id: string
        }
        Update: {
          author_role?: string | null
          category?: string | null
          created_at?: string
          id?: string
          kind?: string
          message?: string
          order_id?: string
          rating?: number | null
          verified_auth_user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "order_feedback_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
      }
      order_feedback_recipients: {
        Row: {
          created_at: string
          order_id: string
          recipient_email: string
        }
        Insert: {
          created_at?: string
          order_id: string
          recipient_email: string
        }
        Update: {
          created_at?: string
          order_id?: string
          recipient_email?: string
        }
        Relationships: [
          {
            foreignKeyName: "order_feedback_recipients_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: true
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
      }
      order_items: {
        Row: {
          declared_value: number | null
          height: number | null
          id: string
          item_name: string
          item_type: string | null
          length: number | null
          note: string | null
          order_id: string
          quantity: number
          weight: number | null
          width: number | null
        }
        Insert: {
          declared_value?: number | null
          height?: number | null
          id?: string
          item_name: string
          item_type?: string | null
          length?: number | null
          note?: string | null
          order_id: string
          quantity?: number
          weight?: number | null
          width?: number | null
        }
        Update: {
          declared_value?: number | null
          height?: number | null
          id?: string
          item_name?: string
          item_type?: string | null
          length?: number | null
          note?: string | null
          order_id?: string
          quantity?: number
          weight?: number | null
          width?: number | null
        }
        Relationships: [
          {
            foreignKeyName: "order_items_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
        ]
      }
      order_statuses: {
        Row: {
          code: string
          description: string | null
          id: string
          is_final: boolean
          name: string
        }
        Insert: {
          code: string
          description?: string | null
          id?: string
          is_final?: boolean
          name: string
        }
        Update: {
          code?: string
          description?: string | null
          id?: string
          is_final?: boolean
          name?: string
        }
        Relationships: []
      }
      orders: {
        Row: {
          cancel_reason: string | null
          cancelled_at: string | null
          cancelled_by: string | null
          refund_note: string | null
          cod_amount: number
          created_at: string
          created_by: string
          creation_idempotency_key: string | null
          creation_request_hash: string | null
          delivery_address_id: string
          delivery_warehouse_id: string | null
          expected_delivery_date: string | null
          id: string
          note: string | null
          order_created_outbox_required: boolean
          pickup_address_id: string
          pickup_warehouse_id: string | null
          public_tracking_token: string
          qr_code: string
          receiver_id: string
          receiver_user_id: string | null
          sender_id: string
          sender_user_id: string | null
          service_type: string
          shipping_fee_payer: string | null
          shipping_handover_id: string | null
          shipping_payment_method: string | null
          shipping_payment_status: string
          shipping_paid_at: string | null
          return_fee: number
          outbound_fee_paid_at: string | null
          shipping_paid_by: string | null
          shipping_payee_account_name: string | null
          shipping_payee_account_number: string | null
          shipping_payee_bank_bin: string | null
          shipping_payee_bank_name: string | null
          shipping_payee_kind: string | null
          shipping_payee_qr_url: string | null
          shipping_transferred_at: string | null
          status_id: string
          total_fee: number
          tracking_code: string
          updated_at: string
        }
        Insert: {
          cancel_reason?: string | null
          cancelled_at?: string | null
          cancelled_by?: string | null
          refund_note?: string | null
          cod_amount?: number
          created_at?: string
          created_by: string
          creation_idempotency_key?: string | null
          creation_request_hash?: string | null
          delivery_address_id: string
          delivery_warehouse_id?: string | null
          expected_delivery_date?: string | null
          id?: string
          note?: string | null
          order_created_outbox_required?: boolean
          pickup_address_id: string
          pickup_warehouse_id?: string | null
          public_tracking_token?: string
          qr_code: string
          receiver_id: string
          receiver_user_id?: string | null
          sender_id: string
          sender_user_id?: string | null
          service_type?: string
          shipping_fee_payer?: string | null
          shipping_handover_id?: string | null
          shipping_payment_method?: string | null
          shipping_payment_status?: string
          shipping_paid_at?: string | null
          return_fee?: number
          outbound_fee_paid_at?: string | null
          shipping_paid_by?: string | null
          shipping_payee_account_name?: string | null
          shipping_payee_account_number?: string | null
          shipping_payee_bank_bin?: string | null
          shipping_payee_bank_name?: string | null
          shipping_payee_kind?: string | null
          shipping_payee_qr_url?: string | null
          shipping_transferred_at?: string | null
          status_id: string
          total_fee?: number
          tracking_code: string
          updated_at?: string
        }
        Update: {
          cancel_reason?: string | null
          cancelled_at?: string | null
          cancelled_by?: string | null
          refund_note?: string | null
          cod_amount?: number
          created_at?: string
          created_by?: string
          creation_idempotency_key?: string | null
          creation_request_hash?: string | null
          delivery_address_id?: string
          delivery_warehouse_id?: string | null
          expected_delivery_date?: string | null
          id?: string
          note?: string | null
          order_created_outbox_required?: boolean
          pickup_address_id?: string
          pickup_warehouse_id?: string | null
          public_tracking_token?: string
          qr_code?: string
          receiver_id?: string
          receiver_user_id?: string | null
          sender_id?: string
          sender_user_id?: string | null
          service_type?: string
          shipping_fee_payer?: string | null
          shipping_handover_id?: string | null
          shipping_payment_method?: string | null
          shipping_payment_status?: string
          shipping_paid_at?: string | null
          return_fee?: number
          outbound_fee_paid_at?: string | null
          shipping_paid_by?: string | null
          shipping_payee_account_name?: string | null
          shipping_payee_account_number?: string | null
          shipping_payee_bank_bin?: string | null
          shipping_payee_bank_name?: string | null
          shipping_payee_kind?: string | null
          shipping_payee_qr_url?: string | null
          shipping_transferred_at?: string | null
          status_id?: string
          total_fee?: number
          tracking_code?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "orders_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "orders_delivery_address_id_fkey"
            columns: ["delivery_address_id"]
            isOneToOne: false
            referencedRelation: "addresses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "orders_delivery_warehouse_id_fkey"
            columns: ["delivery_warehouse_id"]
            isOneToOne: false
            referencedRelation: "warehouses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "orders_pickup_address_id_fkey"
            columns: ["pickup_address_id"]
            isOneToOne: false
            referencedRelation: "addresses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "orders_pickup_warehouse_id_fkey"
            columns: ["pickup_warehouse_id"]
            isOneToOne: false
            referencedRelation: "warehouses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "orders_receiver_id_fkey"
            columns: ["receiver_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "orders_sender_id_fkey"
            columns: ["sender_id"]
            isOneToOne: false
            referencedRelation: "contacts"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "orders_status_id_fkey"
            columns: ["status_id"]
            isOneToOne: false
            referencedRelation: "order_statuses"
            referencedColumns: ["id"]
          },
        ]
      }
      password_reset_tokens: {
        Row: {
          created_at: string
          expires_at: string
          id: string
          token_hash: string
          used_at: string | null
          user_id: string
        }
        Insert: {
          created_at?: string
          expires_at: string
          id?: string
          token_hash: string
          used_at?: string | null
          user_id: string
        }
        Update: {
          created_at?: string
          expires_at?: string
          id?: string
          token_hash?: string
          used_at?: string | null
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "password_reset_tokens_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      payment_accounts: {
        Row: {
          account_name: string
          account_number: string
          bank_bin: string | null
          bank_code: string | null
          bank_name: string
          created_at: string
          id: string
          is_active: boolean
          kind: string
          note: string
          qr_image_url: string | null
          updated_at: string
        }
        Insert: {
          account_name: string
          account_number: string
          bank_bin?: string | null
          bank_code?: string | null
          bank_name: string
          created_at?: string
          id?: string
          is_active?: boolean
          kind: string
          note?: string
          qr_image_url?: string | null
          updated_at?: string
        }
        Update: {
          account_name?: string
          account_number?: string
          bank_bin?: string | null
          bank_code?: string | null
          bank_name?: string
          created_at?: string
          id?: string
          is_active?: boolean
          kind?: string
          note?: string
          qr_image_url?: string | null
          updated_at?: string
        }
        Relationships: []
      }
      permissions: {
        Row: {
          code: string
          created_at: string
          description: string | null
          id: string
          module: string
          name: string
          updated_at: string
        }
        Insert: {
          code: string
          created_at?: string
          description?: string | null
          id?: string
          module: string
          name: string
          updated_at?: string
        }
        Update: {
          code?: string
          created_at?: string
          description?: string | null
          id?: string
          module?: string
          name?: string
          updated_at?: string
        }
        Relationships: []
      }
      public_tracking_rate_limits: {
        Row: {
          client_key: string
          request_count: number
          window_started_at: string
        }
        Insert: {
          client_key: string
          request_count?: number
          window_started_at?: string
        }
        Update: {
          client_key?: string
          request_count?: number
          window_started_at?: string
        }
        Relationships: []
      }
      refresh_tokens: {
        Row: {
          created_at: string
          expires_at: string
          id: string
          revoked_at: string | null
          token_hash: string
          user_id: string
        }
        Insert: {
          created_at?: string
          expires_at: string
          id?: string
          revoked_at?: string | null
          token_hash: string
          user_id: string
        }
        Update: {
          created_at?: string
          expires_at?: string
          id?: string
          revoked_at?: string | null
          token_hash?: string
          user_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "refresh_tokens_user_id_fkey"
            columns: ["user_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
        ]
      }
      role_permissions: {
        Row: {
          permission_id: string
          role_id: string
        }
        Insert: {
          permission_id: string
          role_id: string
        }
        Update: {
          permission_id?: string
          role_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "role_permissions_permission_id_fkey"
            columns: ["permission_id"]
            isOneToOne: false
            referencedRelation: "permissions"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "role_permissions_role_id_fkey"
            columns: ["role_id"]
            isOneToOne: false
            referencedRelation: "roles"
            referencedColumns: ["id"]
          },
        ]
      }
      roles: {
        Row: {
          code: string
          created_at: string
          description: string | null
          id: string
          name: string
          updated_at: string
        }
        Insert: {
          code: string
          created_at?: string
          description?: string | null
          id?: string
          name: string
          updated_at?: string
        }
        Update: {
          code?: string
          created_at?: string
          description?: string | null
          id?: string
          name?: string
          updated_at?: string
        }
        Relationships: []
      }
      shipment_legs: {
        Row: {
          assigned_at: string | null
          assigned_by: string | null
          assigned_staff_id: string | null
          attempt_no: number
          completed_at: string | null
          created_at: string
          from_warehouse_id: string | null
          id: string
          is_return: boolean
          leg_type: string
          note: string | null
          order_id: string
          responsibility_province: string | null
          sequence_no: number
          started_at: string | null
          status: string
          to_warehouse_id: string | null
          updated_at: string
        }
        Insert: {
          assigned_at?: string | null
          assigned_by?: string | null
          assigned_staff_id?: string | null
          attempt_no?: number
          completed_at?: string | null
          created_at?: string
          from_warehouse_id?: string | null
          id?: string
          is_return?: boolean
          leg_type: string
          note?: string | null
          order_id: string
          responsibility_province?: string | null
          sequence_no: number
          started_at?: string | null
          status?: string
          to_warehouse_id?: string | null
          updated_at?: string
        }
        Update: {
          assigned_at?: string | null
          assigned_by?: string | null
          assigned_staff_id?: string | null
          attempt_no?: number
          completed_at?: string | null
          created_at?: string
          from_warehouse_id?: string | null
          id?: string
          is_return?: boolean
          leg_type?: string
          note?: string | null
          order_id?: string
          responsibility_province?: string | null
          sequence_no?: number
          started_at?: string | null
          status?: string
          to_warehouse_id?: string | null
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "shipment_legs_assigned_by_fkey"
            columns: ["assigned_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "shipment_legs_assigned_staff_id_fkey"
            columns: ["assigned_staff_id"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "shipment_legs_from_warehouse_id_fkey"
            columns: ["from_warehouse_id"]
            isOneToOne: false
            referencedRelation: "warehouses"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "shipment_legs_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "shipment_legs_to_warehouse_id_fkey"
            columns: ["to_warehouse_id"]
            isOneToOne: false
            referencedRelation: "warehouses"
            referencedColumns: ["id"]
          },
        ]
      }
      system_settings: {
        Row: {
          description: string | null
          id: string
          key: string
          updated_at: string
          value: string | null
        }
        Insert: {
          description?: string | null
          id?: string
          key: string
          updated_at?: string
          value?: string | null
        }
        Update: {
          description?: string | null
          id?: string
          key?: string
          updated_at?: string
          value?: string | null
        }
        Relationships: []
      }
      users: {
        Row: {
          shipper_type: string
          daily_assignment_limit: number | null
          avatar: string | null
          created_at: string
          email: string
          full_name: string
          id: string
          last_login_at: string | null
          password_hash: string
          phone: string | null
          province: string | null
          role_id: string
          status: Database["public"]["Enums"]["user_status"]
          updated_at: string
          warehouse_id: string | null
        }
        Insert: {
          shipper_type?: string
          daily_assignment_limit?: number | null
          avatar?: string | null
          created_at?: string
          email: string
          full_name: string
          id?: string
          last_login_at?: string | null
          password_hash: string
          phone?: string | null
          province?: string | null
          role_id: string
          status?: Database["public"]["Enums"]["user_status"]
          updated_at?: string
          warehouse_id?: string | null
        }
        Update: {
          shipper_type?: string
          daily_assignment_limit?: number | null
          avatar?: string | null
          created_at?: string
          email?: string
          full_name?: string
          id?: string
          last_login_at?: string | null
          password_hash?: string
          phone?: string | null
          province?: string | null
          role_id?: string
          status?: Database["public"]["Enums"]["user_status"]
          updated_at?: string
          warehouse_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "users_role_id_fkey"
            columns: ["role_id"]
            isOneToOne: false
            referencedRelation: "roles"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "users_warehouse_id_fkey"
            columns: ["warehouse_id"]
            isOneToOne: false
            referencedRelation: "warehouses"
            referencedColumns: ["id"]
          },
        ]
      }
      warehouse_events: {
        Row: {
          actual_weight_kg: number | null
          attempt_no: number
          event_time: string
          event_type: string
          id: string
          note: string | null
          order_id: string
          package_condition: string | null
          performed_by: string
          shipment_leg_id: string
          warehouse_id: string
        }
        Insert: {
          actual_weight_kg?: number | null
          attempt_no?: number
          event_time?: string
          event_type: string
          id?: string
          note?: string | null
          order_id: string
          package_condition?: string | null
          performed_by: string
          shipment_leg_id: string
          warehouse_id: string
        }
        Update: {
          actual_weight_kg?: number | null
          attempt_no?: number
          event_time?: string
          event_type?: string
          id?: string
          note?: string | null
          order_id?: string
          package_condition?: string | null
          performed_by?: string
          shipment_leg_id?: string
          warehouse_id?: string
        }
        Relationships: [
          {
            foreignKeyName: "warehouse_events_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "warehouse_events_performed_by_fkey"
            columns: ["performed_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "warehouse_events_shipment_leg_id_fkey"
            columns: ["shipment_leg_id"]
            isOneToOne: false
            referencedRelation: "shipment_legs"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "warehouse_events_warehouse_id_fkey"
            columns: ["warehouse_id"]
            isOneToOne: false
            referencedRelation: "warehouses"
            referencedColumns: ["id"]
          },
        ]
      }
      warehouses: {
        Row: {
          address_line: string
          capacity: number | null
          code: string
          created_at: string
          district: string | null
          geocoded_at: string | null
          id: string
          latitude: number | null
          longitude: number | null
          name: string
          parent_warehouse_id: string | null
          place_id: string | null
          province: string
          region_code: string | null
          status: string
          updated_at: string
          ward: string | null
          warehouse_level: string
        }
        Insert: {
          address_line: string
          capacity?: number | null
          code: string
          created_at?: string
          district?: string | null
          geocoded_at?: string | null
          id?: string
          latitude?: number | null
          longitude?: number | null
          name: string
          parent_warehouse_id?: string | null
          place_id?: string | null
          province: string
          region_code?: string | null
          status?: string
          updated_at?: string
          ward?: string | null
          warehouse_level?: string
        }
        Update: {
          address_line?: string
          capacity?: number | null
          code?: string
          created_at?: string
          district?: string | null
          geocoded_at?: string | null
          id?: string
          latitude?: number | null
          longitude?: number | null
          name?: string
          parent_warehouse_id?: string | null
          place_id?: string | null
          province?: string
          region_code?: string | null
          status?: string
          updated_at?: string
          ward?: string | null
          warehouse_level?: string
        }
        Relationships: [
          {
            foreignKeyName: "warehouses_parent_warehouse_id_fkey"
            columns: ["parent_warehouse_id"]
            isOneToOne: false
            referencedRelation: "warehouses"
            referencedColumns: ["id"]
          },
        ]
      }
      administrative_areas: {
        Row: {
          created_at: string
          id: string
          level: string
          name: string
          parent_id: string | null
          status: string
          updated_at: string
        }
        Insert: {
          created_at?: string
          id?: string
          level: string
          name: string
          parent_id?: string | null
          status?: string
          updated_at?: string
        }
        Update: {
          created_at?: string
          id?: string
          level?: string
          name?: string
          parent_id?: string | null
          status?: string
          updated_at?: string
        }
        Relationships: [
          {
            foreignKeyName: "administrative_areas_parent_id_fkey"
            columns: ["parent_id"]
            isOneToOne: false
            referencedRelation: "administrative_areas"
            referencedColumns: ["id"]
          },
        ]
      }
      shipment_exceptions: {
        Row: {
          created_at: string
          created_by: string
          details: Json
          exception_type: string
          id: string
          order_id: string
          reason: string
          shipment_leg_id: string | null
        }
        Insert: {
          created_at?: string
          created_by: string
          details?: Json
          exception_type: string
          id?: string
          order_id: string
          reason: string
          shipment_leg_id?: string | null
        }
        Update: {
          created_at?: string
          created_by?: string
          details?: Json
          exception_type?: string
          id?: string
          order_id?: string
          reason?: string
          shipment_leg_id?: string | null
        }
        Relationships: [
          {
            foreignKeyName: "shipment_exceptions_created_by_fkey"
            columns: ["created_by"]
            isOneToOne: false
            referencedRelation: "users"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "shipment_exceptions_order_id_fkey"
            columns: ["order_id"]
            isOneToOne: false
            referencedRelation: "orders"
            referencedColumns: ["id"]
          },
          {
            foreignKeyName: "shipment_exceptions_shipment_leg_id_fkey"
            columns: ["shipment_leg_id"]
            isOneToOne: false
            referencedRelation: "shipment_legs"
            referencedColumns: ["id"]
          },
        ]
      }
      shipping_area_surcharges: {
        Row: {
          apply_to: string
          created_at: string
          id: string
          note: string | null
          province: string
          status: string
          surcharge_fee: number
          updated_at: string
          ward: string | null
        }
        Insert: {
          apply_to?: string
          created_at?: string
          id?: string
          note?: string | null
          province: string
          status?: string
          surcharge_fee: number
          updated_at?: string
          ward?: string | null
        }
        Update: {
          apply_to?: string
          created_at?: string
          id?: string
          note?: string | null
          province?: string
          status?: string
          surcharge_fee?: number
          updated_at?: string
          ward?: string | null
        }
        Relationships: []
      }
      shipping_tariffs: {
        Row: {
          base_fee: number
          created_at: string
          id: string
          service_type: string
          status: string
          step_fee: number
          updated_at: string
          zone: string
        }
        Insert: {
          base_fee: number
          created_at?: string
          id?: string
          service_type: string
          status?: string
          step_fee: number
          updated_at?: string
          zone: string
        }
        Update: {
          base_fee?: number
          created_at?: string
          id?: string
          service_type?: string
          status?: string
          step_fee?: number
          updated_at?: string
          zone?: string
        }
        Relationships: []
      }
    }
    Views: {
      [_ in never]: never
    }
    Functions: {
      acquire_blockchain_dispatch_lock: {
        Args: {
          p_chain_id: number
          p_lease_seconds: number
          p_operator_address: string
          p_owner_token: string
        }
        Returns: Json
      }
      finalize_blockchain_dispatch_event: {
        Args: {
          p_block_number: number
          p_chain_id: number
          p_chain_timestamp: string | null
          p_event_id: string
          p_expected_transaction_hash: string
          p_final_status: string
          p_final_transaction_hash: string
          p_operator_address: string | null
          p_owner_token: string | null
        }
        Returns: boolean
      }
      materialize_delivery_event_outbox_hash: {
        Args: {
          p_computed_hash: string
          p_delivery_event_id: string
          p_expected_payload: Json
        }
        Returns: boolean
      }
      release_blockchain_dispatch_lock: {
        Args: {
          p_chain_id: number
          p_event_id: string | null
          p_operator_address: string
          p_owner_token: string
          p_reason: string
          p_transaction_hash: string | null
        }
        Returns: boolean
      }
      transition_blockchain_dispatch_lock: {
        Args: {
          p_chain_id: number
          p_event_id: string
          p_expected_phase: string
          p_next_phase: string
          p_operator_address: string
          p_owner_token: string
          p_reason: string | null
          p_transaction_hash: string | null
        }
        Returns: boolean
      }
      sum_collected_cod_amount: {
        Args: Record<PropertyKey, never>
        Returns: number
      }
      search_orders_page_scoped: {
        Args: {
          p_created_before: string | null
          p_created_from: string | null
          p_customer_direction: string | null
          p_customer_user_id: string | null
          p_delivery_staff_id: string | null
          p_page: number
          p_page_size: number
          p_search: string | null
          p_status_code: string | null
          p_warehouse_ids: string[] | null
        }
        Returns: {
          order_id: string | null
          total_count: number
        }[]
      }
      record_delivery_event_atomic: {
        Args: {
          p_actor_id: string
          p_actor_role_code: string
          p_cod_collected: boolean
          p_delivery_id: string
          p_expected_attempt_no: number
          p_idempotency_key: string
          p_image_url: string | null
          p_location_lat: number | null
          p_location_lng: number | null
          p_note: string | null
          p_request_hash: string
          p_status_code: string
        }
        Returns: Json
      }
      search_orders_page: {
        Args: {
          p_page: number
          p_page_size: number
          p_search: string | null
          p_status_code: string | null
          p_visible_order_ids: string[] | null
        }
        Returns: {
          order_id: string | null
          total_count: number
        }[]
      }
      renotify_unresolved_alerts: {
        Args: { p_hours?: number }
        Returns: number
      }
      search_orders_page_filtered: {
        Args: {
          p_created_before: string | null
          p_created_from: string | null
          p_page: number
          p_page_size: number
          p_search: string | null
          p_status_code: string | null
          p_visible_order_ids: string[] | null
        }
        Returns: {
          order_id: string | null
          total_count: number
        }[]
      }
      confirm_receiver_delivery_atomic: {
        Args: {
          p_confirmed_at: string
          p_delivery_id: string
          p_enqueue_blockchain: boolean
          p_event_data_hash: string | null
          p_event_payload: Json | null
          p_event_type: string | null
          p_note: string | null
          p_order_id: string
          p_user_role: string
          p_user_id: string
        }
        Returns: Json
      }
      create_order_with_items: {
        Args: {
          p_idempotency_key: string
          p_items: Json
          p_order: Json
          p_request_hash: string
        }
        Returns: {
          delivery_warehouse_id: string
          id: string
          pickup_warehouse_id: string
          qr_code: string
          tracking_code: string
          was_created: boolean
        }[]
      }
      assign_delivery_atomic: {
        Args: {
          p_assigned_by: string
          p_assigned_at: string
          p_delivery_staff_id: string
          p_expected_assigned_staff_id: string | null
          p_expected_status: string
          p_expected_updated_at: string
          p_order_id: string
          p_shipment_leg_id: string
        }
        Returns: Json
      }
      create_admin_user_atomic: {
        Args: {
          p_email: string
          p_full_name: string
          p_password_hash: string
          p_phone: string | null
          p_role_id: string
        }
        Returns: Json
      }
      confirm_cash_handover: {
        Args: { p_id: string; p_note: string; p_received?: number | null; p_user: string }
        Returns: undefined
      }
      create_cash_handover: {
        Args: { p_shipper: string }
        Returns: string
      }
      create_guest_order: {
        Args: { p_payload: Json }
        Returns: {
          actor_id: string
          order_id: string
          tracking_code: string
        }[]
      }
      update_admin_managed_user_atomic: {
        Args: {
          p_actor_id: string
          p_full_name: string | null
          p_phone: string | null
          p_province: string | null
          p_role_id: string | null
          p_set_full_name: boolean
          p_set_phone: boolean
          p_set_province: boolean
          p_set_role: boolean
          p_set_status: boolean
          p_set_warehouse: boolean
          p_status: Database["public"]["Enums"]["user_status"] | null
          p_user_id: string
          p_warehouse_id: string | null
        }
        Returns: Json
      }
      notify_order_customers: {
        Args: {
          p_message: string
          p_order_id: string
          p_title: string
          p_type: string
        }
        Returns: undefined
      }
      reject_cash_handover: {
        Args: { p_id: string; p_note: string; p_received?: number | null; p_user: string }
        Returns: undefined
      }
      reset_password_with_token: {
        Args: { p_password_hash: string; p_token_hash: string }
        Returns: boolean
      }
      take_public_tracking_slot: {
        Args: {
          p_client_key: string
          p_limit: number
          p_window_seconds: number
        }
        Returns: boolean
      }
      cancel_order: {
        Args: {
          p_actor: string
          p_order_id: string
          p_reason: string
          p_refund_note?: string | null
        }
        Returns: {
          previous_status: string
          refund_required: boolean
          tracking_code: string
        }[]
      }
      update_order_details: {
        Args: {
          p_changes: Json
          p_items?: Json | null
          p_order_id: string
        }
        Returns: Json
      }
      recover_hashless_submitting_event: {
        Args: {
          p_action: string
          p_event_id: string
          p_min_age_seconds?: number
          p_transaction_hash?: string | null
        }
        Returns: string
      }
      start_manual_return: {
        Args: {
          p_actor: string
          p_details: Json
          p_keep_through: number
          p_new_legs: Json
          p_order_id: string
          p_reason: string
        }
        Returns: string
      }
      apply_shipment_exception: {
        Args: {
          p_actor: string
          p_details: Json
          p_exception_type: string
          p_keep_through: number | null
          p_leg_id: string | null
          p_leg_new_to: string | null
          p_leg_reset: boolean
          p_new_delivery_wh: string | null
          p_new_legs: Json | null
          p_order_id: string
          p_reason: string
        }
        Returns: string
      }
    }
    Enums: {
      cod_transaction_status: "pending" | "collected" | "reconciled"
      contact_type: "sender" | "receiver" | "both"
      delivery_attempt_result: "success" | "failed"
      user_status: "active" | "inactive" | "suspended"
    }
    CompositeTypes: {
      [_ in never]: never
    }
  }
}

type DatabaseWithoutInternals = Omit<Database, "__InternalSupabase">

type DefaultSchema = DatabaseWithoutInternals[Extract<keyof Database, "public">]

export type Tables<
  DefaultSchemaTableNameOrOptions extends
  | keyof (DefaultSchema["Tables"] & DefaultSchema["Views"])
  | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
      DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? (DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"] &
    DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Views"])[TableName] extends {
      Row: infer R
    }
  ? R
  : never
  : DefaultSchemaTableNameOrOptions extends keyof (DefaultSchema["Tables"] &
    DefaultSchema["Views"])
  ? (DefaultSchema["Tables"] &
    DefaultSchema["Views"])[DefaultSchemaTableNameOrOptions] extends {
      Row: infer R
    }
  ? R
  : never
  : never

export type TablesInsert<
  DefaultSchemaTableNameOrOptions extends
  | keyof DefaultSchema["Tables"]
  | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
    Insert: infer I
  }
  ? I
  : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
    Insert: infer I
  }
  ? I
  : never
  : never

export type TablesUpdate<
  DefaultSchemaTableNameOrOptions extends
  | keyof DefaultSchema["Tables"]
  | { schema: keyof DatabaseWithoutInternals },
  TableName extends (DefaultSchemaTableNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"]
    : never) = never,
> = DefaultSchemaTableNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaTableNameOrOptions["schema"]]["Tables"][TableName] extends {
    Update: infer U
  }
  ? U
  : never
  : DefaultSchemaTableNameOrOptions extends keyof DefaultSchema["Tables"]
  ? DefaultSchema["Tables"][DefaultSchemaTableNameOrOptions] extends {
    Update: infer U
  }
  ? U
  : never
  : never

export type Enums<
  DefaultSchemaEnumNameOrOptions extends
  | keyof DefaultSchema["Enums"]
  | { schema: keyof DatabaseWithoutInternals },
  EnumName extends (DefaultSchemaEnumNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"]
    : never) = never,
> = DefaultSchemaEnumNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[DefaultSchemaEnumNameOrOptions["schema"]]["Enums"][EnumName]
  : DefaultSchemaEnumNameOrOptions extends keyof DefaultSchema["Enums"]
  ? DefaultSchema["Enums"][DefaultSchemaEnumNameOrOptions]
  : never

export type CompositeTypes<
  PublicCompositeTypeNameOrOptions extends
  | keyof DefaultSchema["CompositeTypes"]
  | { schema: keyof DatabaseWithoutInternals },
  CompositeTypeName extends (PublicCompositeTypeNameOrOptions extends {
    schema: keyof DatabaseWithoutInternals
  }
    ? keyof DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"]
    : never) = never,
> = PublicCompositeTypeNameOrOptions extends {
  schema: keyof DatabaseWithoutInternals
}
  ? DatabaseWithoutInternals[PublicCompositeTypeNameOrOptions["schema"]]["CompositeTypes"][CompositeTypeName]
  : PublicCompositeTypeNameOrOptions extends keyof DefaultSchema["CompositeTypes"]
  ? DefaultSchema["CompositeTypes"][PublicCompositeTypeNameOrOptions]
  : never

export const Constants = {
  public: {
    Enums: {
      cod_transaction_status: ["pending", "collected", "reconciled"],
      contact_type: ["sender", "receiver", "both"],
      delivery_attempt_result: ["success", "failed"],
      user_status: ["active", "inactive", "suspended"],
    },
  },
} as const
