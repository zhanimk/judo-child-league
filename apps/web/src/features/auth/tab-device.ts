type DeviceStorage = Pick<Storage, 'getItem' | 'setItem'>;
type DeviceLocks = {
  request: (
    name: string,
    options: { ifAvailable: true },
    callback: (lock: unknown) => Promise<void>,
  ) => Promise<unknown>;
};
const deviceKey = 'judo.tab-device.v1';
const uuid = /^[a-f\d]{8}(-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
export async function acquireTabDevice(
  storage: DeviceStorage,
  locks: DeviceLocks,
  randomId: () => string,
  durableStorage?: DeviceStorage,
): Promise<{ id: string; duplicated: boolean }> {
  const browserId = durableStorage?.getItem('judo.browser-device.v1');
  let id = storage.getItem(deviceKey) ?? browserId ?? randomId();
  if (!uuid.test(id)) throw new Error('DEVICE_STORAGE_INVALID');
  let duplicated = false;
  for (let attempt = 0; attempt < 3; attempt++) {
    storage.setItem(deviceKey, id);
    const acquired = await new Promise<boolean>((resolve, reject) => {
      void locks
        .request('judo-tab-device:' + id, { ifAvailable: true }, async (lock) => {
          resolve(!!lock);
          // The browser releases this lock when the document is destroyed.
          if (lock) await new Promise<void>(() => {});
        })
        .catch(reject);
    });
    if (acquired) {
      if (!duplicated && (!browserId || browserId === id))
        durableStorage?.setItem('judo.browser-device.v1', id);
      return { id, duplicated };
    }
    duplicated = true;
    id = randomId();
  }
  throw new Error('DEVICE_TAB_LOCKED');
}
