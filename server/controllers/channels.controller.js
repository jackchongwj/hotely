import { authorise, ChannelError, channelOverview, importBooking } from '../services/channels.service.js';

const fail = (res, error) => {
  if (error instanceof ChannelError) return res.status(error.status).json({ message: error.message });
  console.error('Channel error:', error);
  return res.status(500).json({ message: 'Something went wrong importing the booking.' });
};

// Called by the platform (or its channel manager), not by a signed-in person: it proves itself with the shared secret.
export const receiveBooking = async (req, res) => {
  try {
    const platform = authorise(req.params.platform, req.get('X-Channel-Secret'), req.body?.propertyId);
    res.json(await importBooking(platform.id, req.body));
  } catch (e) { fail(res, e); }
};

export const getChannels = async (_req, res) => {
  try { res.json(await channelOverview()); } catch (e) { fail(res, e); }
};
