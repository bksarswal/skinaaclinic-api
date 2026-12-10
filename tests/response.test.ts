import { describe, it, expect, vi } from 'vitest';
import type { Response } from 'express';
import { sendSuccess } from '../src/utils/response.js';

function createMockResponse() {
  const res = {} as unknown as Response;
  res.status = vi.fn().mockReturnValue(res);
  res.json = vi.fn().mockReturnValue(res);
  return res;
}

describe('Response helpers', () => {
  describe('sendSuccess', () => {
    it('sends standardized success response with default status 200 and data', () => {
      const res = createMockResponse();
      const data = { id: '123', name: 'Example' };

      sendSuccess(res, { message: 'Fetched successfully', data });

      expect(res.status).toHaveBeenCalledWith(200);
      expect(res.json).toHaveBeenCalledWith({
        success: true,
        message: 'Fetched successfully',
        data,
      });
    });

    it('sends standardized success response with custom status code and no data', () => {
      const res = createMockResponse();

      sendSuccess(res, { statusCode: 204, message: 'Item deleted' });

      expect(res.status).toHaveBeenCalledWith(204);
      expect(res.json).toHaveBeenCalledWith({
        success: true,
        message: 'Item deleted',
      });
    });
  });
});
