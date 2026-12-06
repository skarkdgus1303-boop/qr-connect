
app.post('/api/admin/files', requireAdmin, (req, res) => {
  upload.single('file')(req, res, err => {
    if (err) {
      console.error('파일 업로드 오류:', err);

      return res.status(400).json({
        error: err.message || '파일 업로드에 실패했습니다.'
      });
    }

    if (!req.file) {
      return res.status(400).json({
        error: '파일을 선택하세요.'
      });
    }

    try {
      const item = {
        id: crypto.randomUUID(),
        name: safeName(req.file.originalname),
        storageName: req.file.filename,
        size: req.file.size,
        uploadedAt: new Date().toISOString()
      };

      files.push(item);

      try {
        saveFiles();
      } catch (error) {
        files.pop();
        fs.unlinkSync(req.file.path);
        throw error;
      }

      console.log('파일 업로드 완료:', item.name);
      console.log('파일 크기:', item.size);

      res.json({
        ok: true,
        file: item,
        message: '파일 업로드가 완료되었습니다.'
      });

    } catch (error) {
      console.error('파일 저장 오류:', error);

      res.status(500).json({
        error: '파일 정보 저장에 실패했습니다.'
      });
    }
  });
});
