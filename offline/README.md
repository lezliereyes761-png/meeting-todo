# Windows 离线转写

将整个项目解压到希望保存模型的磁盘。运行 Install-on-D.cmd（兼容旧版的文件名）。安装器会复用已有的 D:\MeetingTodo-Local，否则把模型安装在脚本旁边的 MeetingTodo-Local 目录。也可以在启动前通过 MEETING_TODO_HOME 指定一个可写目录。首次使用需要联网和至少 2 GiB 空闲空间。

安装成功后，在安装器打印的目标目录中找到 Transcribe-Local.cmd，把 M4A 或 MP3 拖到它上面。终端会打印 TXT 和 SRT 的完整保存位置。网页上选择「从 TXT 转写稿新建会议」，导入 TXT，设置会议日期再提取待办。

默认识别中文，使用 CPU 的四个线程。下载内容按 SHA-256 校验。录音、模型、临时文件和导出的文本应留在自己的电脑上。请勿将这些文件上传到仓库。
