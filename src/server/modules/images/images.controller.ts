import type { Request, Response } from 'express'
import * as service from './images.service'

export async function fetchImage(req: Request, res: Response) {
  const data = await service.fetchImageAsDataUrl(req.body.url)
  res.json({ success: true, data })
}
