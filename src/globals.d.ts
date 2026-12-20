interface FilePickerType {
  description: string;
  accept: Record<string, string[]>;
}
interface Window {
  appWindow?: import('./shell').AppWindow;
  showSaveFilePicker?: (options: {
    suggestedName?: string;
    startIn?: FileSystemHandle;
    types?: FilePickerType[];
  }) => Promise<FileSystemFileHandle>;
  showOpenFilePicker?: (options: { multiple?: boolean; types?: FilePickerType[] }) => Promise<FileSystemFileHandle[]>;
}
interface FileSystemHandle {
  queryPermission?: (options: { mode: 'read' | 'readwrite' }) => Promise<PermissionState>;
  requestPermission?: (options: { mode: 'read' | 'readwrite' }) => Promise<PermissionState>;
}
interface DataTransferItem {
  getAsFileSystemHandle?: () => Promise<FileSystemHandle | null>;
}
