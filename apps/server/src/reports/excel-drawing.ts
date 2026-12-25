import type ExcelJS from 'exceljs';

/**
 * A picture in the top left corner of a sheet. The streaming writer of ExcelJS
 * knows no pictures, only the parts to make one: this adds the drawing, what
 * links it to the sheet, and its content type. ExcelJS is pinned to one version
 * because of it, and a test reads the picture back.
 */

interface Zip { append(content: string | Buffer, entry: { name: string }): void }
interface WriterInternals {
  zip: Zip;
  addContentTypes(): Promise<void>;
}
interface SheetInternals {
  stream: { write(text: string): void };
  _sheetRelsWriter: { addRelationship(relationship: { Target: string; Type: string }): string };
  _writeLegacyData(): void;
}

const OFFICE = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const PACKAGE = 'http://schemas.openxmlformats.org/package/2006/relationships';
const DRAWING = 'http://schemas.openxmlformats.org/drawingml/2006';
const XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
const EMU_PER_PIXEL = 9525;

export function addDrawing(
  workbook: ExcelJS.stream.xlsx.WorkbookWriter,
  sheet: ExcelJS.Worksheet,
  picture: { buffer: Buffer; extension: 'png' | 'jpeg'; width: number; height: number },
): void {
  const writer = workbook as unknown as WriterInternals;
  const page = sheet as unknown as SheetInternals;
  const { width, height, extension } = picture;
  writer.zip.append(picture.buffer, { name: `xl/media/logo.${extension}` });
  writer.zip.append(`${XML}<Relationships xmlns="${PACKAGE}"><Relationship Id="rId1" Type="${OFFICE}/image" Target="../media/logo.${extension}"/></Relationships>`, { name: 'xl/drawings/_rels/drawing1.xml.rels' });
  writer.zip.append(
    `${XML}<xdr:wsDr xmlns:xdr="${DRAWING}/spreadsheetDrawing" xmlns:a="${DRAWING}/main"><xdr:oneCellAnchor>`
      + '<xdr:from><xdr:col>0</xdr:col><xdr:colOff>95250</xdr:colOff><xdr:row>0</xdr:row><xdr:rowOff>47625</xdr:rowOff></xdr:from>'
      + `<xdr:ext cx="${width * EMU_PER_PIXEL}" cy="${height * EMU_PER_PIXEL}"/><xdr:pic><xdr:nvPicPr><xdr:cNvPr id="1" name="Logo" descr="Logo instansi"/><xdr:cNvPicPr><a:picLocks noChangeAspect="1"/></xdr:cNvPicPr></xdr:nvPicPr>`
      + `<xdr:blipFill><a:blip xmlns:r="${OFFICE}" r:embed="rId1"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill>`
      + `<xdr:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${width * EMU_PER_PIXEL}" cy="${height * EMU_PER_PIXEL}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr></xdr:pic><xdr:clientData/></xdr:oneCellAnchor></xdr:wsDr>`,
    { name: 'xl/drawings/drawing1.xml' },
  );

  // The reference stands after everything else in the sheet, where the format wants it.
  const writeLegacyData = page._writeLegacyData.bind(page);
  page._writeLegacyData = () => {
    page.stream.write(`<drawing r:id="${page._sheetRelsWriter.addRelationship({ Target: '../drawings/drawing1.xml', Type: `${OFFICE}/drawing` })}"/>`);
    writeLegacyData();
  };

  const addContentTypes = writer.addContentTypes.bind(writer);
  writer.addContentTypes = async () => {
    const append = writer.zip.append.bind(writer.zip);
    writer.zip.append = (content, entry) =>
      append(
        entry.name === '[Content_Types].xml'
          ? String(content).replace('</Types>', `<Default Extension="${extension}" ContentType="image/${extension}"/><Override PartName="/xl/drawings/drawing1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/></Types>`)
          : content,
        entry,
      );
    try {
      await addContentTypes();
    } finally {
      writer.zip.append = append;
    }
  };
}
