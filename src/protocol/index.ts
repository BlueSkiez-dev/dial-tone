/** Single public entry point of src/protocol. */

export {
  CRC_LEN,
  frameOverhead,
  GGWAVE_MAX_PAYLOAD,
  GROUP_KEY_LEN,
  GROUP_NAME_MAX,
  HEADER_LEN_MULTI,
  HEADER_LEN_SINGLE,
  headerLength,
  IV_LEN,
  MAX_FRAMES,
  MAX_HOP,
  MAX_TTL,
  MESSAGE_ID_LEN,
  plaintextCapacity,
  SEND_TTL,
  SOS_TTL,
  TAG_LEN,
  utf8ByteLength,
  VERSION,
  wireBodyCapacity,
} from "./budget";
export type { CheckWordsErrorCode } from "./check-words";
export { checkWords } from "./check-words";
export {
  decodeFrame,
  encodeFrame,
  frameKey,
  messageKey,
  patchRouting,
} from "./frame";
export { aadFor, ivFor } from "./frame-crypto-inputs";
export type { CompassPoint, LatLon } from "./geo";
export {
  bearingDegrees,
  compassPoint,
  distanceMeters,
  EARTH_RADIUS_M,
} from "./geo";
export type {
  ImportErrorCode,
  KeyRng,
  NewGroupKeyErrorCode,
  OpenErrorCode,
  SealErrorCode,
} from "./group-cipher";
export {
  importGroupKey,
  newGroupKey,
  openBody,
  sealBody,
} from "./group-cipher";
export type { GroupNameReason, KeyOfferErrorCode } from "./key-offer";
export {
  groupNameFromText,
  groupNameText,
  keyOfferBody,
  parseKeyOffer,
  validGroupNameBytes,
} from "./key-offer";
export type {
  DecodedLocation,
  LocationErrorCode,
  LocationFix,
} from "./location";
export {
  ACCURACY_UNKNOWN,
  decodeLocation,
  encodeLocation,
  LOCATION_FIXED_LEN,
} from "./location";
export { newMessageId } from "./message-id";
export type {
  RelayError,
  RelayErrorCode,
  RelayRefusal,
  RelayView,
} from "./relay";
export {
  canRelay,
  checkRelay,
  hasSeen,
  markSeen,
  relayWire,
  SEEN_MAX,
} from "./relay";
export type {
  FrameTemplate,
  MessageInfo,
  Reassembly,
  SplitOptions,
} from "./segment";
export { makeFrames, reassemble, splitPayload } from "./segment";
export type {
  CryptoInputError,
  CryptoInputErrorCode,
  DecodeError,
  DecodeErrorCode,
  EncodeError,
  EncodeErrorCode,
  Frame,
  FrameHeader,
  MakeFramesError,
  MakeFramesErrorCode,
  MessageIdError,
  MessageIdErrorCode,
  MessageType,
  PatchRoutingError,
  PatchRoutingErrorCode,
  ReassembleError,
  ReassembleErrorCode,
  Result,
  SegmentError,
  SegmentErrorCode,
} from "./types";
