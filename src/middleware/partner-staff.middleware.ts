import type { NextFunction, Request, Response } from 'express';
import type { PartnerRole, PartnerStaffContext } from '@agronavis/shared-types';
import { db } from '../config/supabase';
import { forbidden, fromPostgrest, unauthorized } from '../shared/errors';

declare global {
  // eslint-disable-next-line @typescript-eslint/no-namespace
  namespace Express {
    interface Request {
      partnerStaff?: PartnerStaffContext;
    }
  }
}

interface PartnerStaffLookupRow {
  id: string;
  partner_id: string;
  user_id: string;
  role: PartnerRole;
  active: boolean;
  partners: {
    id: string;
    name: string;
    code: string;
    active: boolean;
  };
}

/**
 * Verifies that the authenticated user is an active member of an active partner
 * organization. Normal authenticated farmers do NOT automatically get partner
 * field-staff access. Fails closed on database errors.
 */
export async function requirePartnerStaff(
  req: Request,
  _res: Response,
  next: NextFunction,
): Promise<void> {
  try {
    if (!req.user) throw unauthorized('Authentication required');

    const { data, error } = await db
      .from('partner_staff')
      .select('id, partner_id, user_id, role, active, partners!inner(id, name, code, active)')
      .eq('user_id', req.user.id)
      .eq('active', true)
      .eq('partners.active', true)
      .maybeSingle<PartnerStaffLookupRow>();

    if (error) throw fromPostgrest(error, 'Verify partner staff membership');
    if (!data?.active || !data.partners?.active) {
      throw forbidden('Active partner field staff membership is required');
    }

    req.partnerStaff = {
      staffId: data.id,
      userId: data.user_id,
      partnerId: data.partner_id,
      partnerName: data.partners.name,
      partnerCode: data.partners.code,
      role: data.role,
    };

    next();
  } catch (error) {
    next(error);
  }
}

export function partnerStaff(req: Request): PartnerStaffContext {
  if (!req.partnerStaff) {
    throw forbidden('Active partner field staff membership is required');
  }
  return req.partnerStaff;
}
